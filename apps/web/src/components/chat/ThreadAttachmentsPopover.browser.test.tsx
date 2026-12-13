import { RegistryContext } from "@effect/atom-react";
import {
  ChatAttachmentId,
  EnvironmentId,
  MessageId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { environmentThreadDetails } from "../../state/threads";
import { render } from "../../../test/render";
import { ThreadAttachmentsPopover } from "./ThreadAttachmentsPopover";

const THREAD_REF = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};
const TIMESTAMP = DateTime.makeUnsafe("2026-10-01T12:00:00Z");

function sampleItems(): ReadonlyArray<OrchestrationV2ProjectedTurnItem> {
  return [
    {
      position: 0,
      visibility: "local",
      sourceThreadId: THREAD_REF.threadId,
      sourceItemId: TurnItemId.make("u-1"),
      item: {
        id: TurnItemId.make("u-1"),
        threadId: THREAD_REF.threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        startedAt: TIMESTAMP,
        completedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        type: "user_message",
        messageId: MessageId.make("m-1"),
        createdBy: "user",
        creationSource: "web",
        inputIntent: "turn_start",
        text: "See files",
        attachments: [
          {
            type: "image",
            id: ChatAttachmentId.make("img-1"),
            name: "mockup.png",
            mimeType: "image/png",
            sizeBytes: 2048,
          },
          {
            type: "file",
            id: ChatAttachmentId.make("file-1"),
            name: "spec.pdf",
            mimeType: "application/pdf",
            sizeBytes: 8192,
          },
        ],
      },
    },
    {
      position: 1,
      visibility: "local",
      sourceThreadId: THREAD_REF.threadId,
      sourceItemId: TurnItemId.make("a-1"),
      item: {
        id: TurnItemId.make("a-1"),
        threadId: THREAD_REF.threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "completed",
        title: null,
        startedAt: TIMESTAMP,
        completedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        type: "assistant_message",
        messageId: MessageId.make("m-2"),
        streaming: false,
        text: "Updated [app.ts](/repo/src/app.ts:42) and ![diagram](/repo/docs/diagram.png)",
      },
    },
  ];
}

it("shows an empty state when the thread has no attachments", async () => {
  useRightPanelStore.getState().removeThread(THREAD_REF);
  using _turnItems = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(Atom.make<ReadonlyArray<OrchestrationV2ProjectedTurnItem>>([]));

  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <ThreadAttachmentsPopover threadRef={THREAD_REF} workspaceRoot="/repo" />
    </RegistryContext>,
  );

  await screen.getByRole("button", { name: "Thread attachments" }).click();
  await expect.element(page.getByText("No attachments in this thread yet.")).toBeVisible();
});

it("lists, filters, and opens user and AI attachments", async () => {
  useRightPanelStore.getState().removeThread(THREAD_REF);
  using _turnItems = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(Atom.make(sampleItems()));

  await using screen = await render(
    <RegistryContext value={appAtomRegistry}>
      <ThreadAttachmentsPopover threadRef={THREAD_REF} workspaceRoot="/repo" />
    </RegistryContext>,
  );

  await screen.getByRole("button", { name: "Thread attachments" }).click();
  await expect.element(page.getByText("mockup.png")).toBeVisible();
  await expect.element(page.getByText("spec.pdf")).toBeVisible();
  await expect.element(page.getByText("app.ts")).toBeVisible();
  await expect.element(page.getByText("diagram.png")).toBeVisible();

  await page.getByRole("button", { name: "You" }).click();
  await expect.element(page.getByText("mockup.png")).toBeVisible();
  await expect.element(page.getByText("app.ts")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "AI" }).click();
  await expect.element(page.getByText("app.ts")).toBeVisible();
  await expect.element(page.getByText("diagram.png")).toBeVisible();
  await expect.element(page.getByText("mockup.png")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "Files" }).click();
  await expect.element(page.getByText("app.ts")).toBeVisible();
  await expect.element(page.getByText("diagram.png")).not.toBeInTheDocument();

  await page.getByText("app.ts").click();
  const afterFile = selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    THREAD_REF,
  );
  expect(afterFile.isOpen).toBe(true);
  expect(afterFile.surfaces).toContainEqual(
    expect.objectContaining({ kind: "file", relativePath: "src/app.ts", revealLine: 42 }),
  );
  await expect.element(page.getByText("app.ts")).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Thread attachments" }).click();
  await page.getByText("spec.pdf").click();
  const afterAttachment = selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    THREAD_REF,
  );
  expect(afterAttachment.surfaces).toContainEqual(
    expect.objectContaining({
      kind: "file",
      attachment: expect.objectContaining({ id: "file-1", name: "spec.pdf" }),
    }),
  );
});
