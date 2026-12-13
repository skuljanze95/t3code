import {
  ChatAttachmentId,
  MessageId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { collectThreadAttachments, filterThreadAttachments } from "./threadAttachments.ts";

const THREAD_ID = ThreadId.make("thread-1");
const TIMESTAMP = DateTime.makeUnsafe("2026-10-01T12:00:00Z");

function baseItem(id: string, ordinal: number) {
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: TIMESTAMP,
    completedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  };
}

function projected(
  item: OrchestrationV2TurnItem,
  position: number,
): OrchestrationV2ProjectedTurnItem {
  return {
    position,
    visibility: "local",
    sourceThreadId: THREAD_ID,
    sourceItemId: item.id,
    item,
  };
}

describe("collectThreadAttachments", () => {
  it("collects user attachments from messages and question answers with accurate kinds", () => {
    const rows: OrchestrationV2ProjectedTurnItem[] = [
      projected(
        {
          ...baseItem("u-1", 1),
          type: "user_message",
          messageId: MessageId.make("m-1"),
          createdBy: "user",
          creationSource: "web",
          inputIntent: "turn_start",
          text: "Inspect these",
          attachments: [
            {
              type: "image",
              id: ChatAttachmentId.make("att-img"),
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 1200,
            },
            {
              type: "file",
              id: ChatAttachmentId.make("att-vid"),
              name: "demo.mp4",
              mimeType: "video/mp4",
              sizeBytes: 5000,
            },
            {
              type: "file",
              id: ChatAttachmentId.make("att-aud"),
              name: "voice.mp3",
              mimeType: "audio/mpeg",
              sizeBytes: 3000,
            },
            {
              type: "file",
              id: ChatAttachmentId.make("att-pdf"),
              name: "spec.pdf",
              mimeType: "application/pdf",
              sizeBytes: 9000,
            },
          ],
        },
        0,
      ),
      projected(
        {
          ...baseItem("q-1", 2),
          type: "user_input_request",
          requestId: RuntimeRequestId.make("req-1"),
          questions: [],
          questionAnswer: {
            requestId: "req-1",
            answers: {},
            attachmentsByQuestionId: {
              q1: [
                {
                  type: "image",
                  id: ChatAttachmentId.make("att-q-img"),
                  name: "answer.jpg",
                  mimeType: "image/jpeg",
                  sizeBytes: 800,
                },
              ],
            },
          },
        },
        1,
      ),
    ];

    const result = collectThreadAttachments({ visibleTurnItems: rows, workspaceRoot: "/repo" });
    expect(result.map((item) => [item.source, item.origin, item.kind, item.name])).toEqual([
      ["user", "attachment", "image", "answer.jpg"],
      ["user", "attachment", "file", "spec.pdf"],
      ["user", "attachment", "audio", "voice.mp3"],
      ["user", "attachment", "video", "demo.mp4"],
      ["user", "attachment", "image", "screenshot.png"],
    ]);
  });

  it("extracts AI markdown media, file links, html renders, and tool images while deduplicating", () => {
    const rows: OrchestrationV2ProjectedTurnItem[] = [
      projected(
        {
          ...baseItem("a-1", 1),
          type: "assistant_message",
          messageId: MessageId.make("m-2"),
          streaming: false,
          text: [
            "Check [app.ts](/repo/src/app.ts:12) and [app.ts](/repo/src/app.ts:48).",
            "Ignore [docs](https://example.com/docs), [dir](/repo/src/), and `[/repo/src/code.ts](/repo/src/code.ts)`.",
            "![Architecture](/repo/docs/arch.png)",
            "![Remote](https://cdn.example.com/chart.webp)",
            "![Report](/repo/docs/report.pdf)",
            "![Clip](/tmp/clip.mp3)",
          ].join("\n"),
        },
        0,
      ),
      projected(
        {
          ...baseItem("t-html", 2),
          type: "dynamic_tool",
          toolName: "html_render",
          input: {},
          output: {
            htmlRender: {
              attachmentId: "html-1",
              title: "Latency Chart",
              height: 300,
            },
          },
        },
        1,
      ),
      projected(
        {
          ...baseItem("t-shot", 3),
          type: "dynamic_tool",
          toolName: "device_screenshot",
          input: {},
          output: {
            content: [{ type: "image", data: "aGVsbG8=", mimeType: "image/png" }],
          },
        },
        2,
      ),
    ];

    const result = collectThreadAttachments({ visibleTurnItems: rows, workspaceRoot: "/repo" });
    expect(result.map((item) => [item.source, item.origin, item.kind, item.name])).toEqual([
      ["assistant", "tool-image", "image", "device_screenshot"],
      ["assistant", "attachment", "file", "Latency Chart"],
      ["assistant", "markdown-file", "audio", "clip.mp3"],
      ["assistant", "markdown-file", "file", "report.pdf"],
      ["assistant", "markdown-media", "image", "chart.webp"],
      ["assistant", "markdown-media", "image", "arch.png"],
      ["assistant", "markdown-file", "file", "app.ts"],
    ]);

    const appFile = result.find((item) => item.name === "app.ts");
    expect(appFile).toMatchObject({
      origin: "markdown-file",
      workspaceRelativePath: "src/app.ts",
      line: 12,
    });
    const htmlItem = result.find((item) => item.name === "Latency Chart");
    expect(htmlItem).toMatchObject({
      origin: "attachment",
      htmlRender: true,
      attachment: { id: "html-1", name: "Latency Chart.html", mimeType: "text/html" },
    });
  });

  it("filters by source and category", () => {
    const rows: OrchestrationV2ProjectedTurnItem[] = [
      projected(
        {
          ...baseItem("u-1", 1),
          type: "user_message",
          messageId: MessageId.make("m-1"),
          createdBy: "user",
          creationSource: "web",
          inputIntent: "turn_start",
          text: "",
          attachments: [
            {
              type: "image",
              id: ChatAttachmentId.make("u-img"),
              name: "photo.png",
              mimeType: "image/png",
              sizeBytes: 100,
            },
            {
              type: "file",
              id: ChatAttachmentId.make("u-doc"),
              name: "notes.txt",
              mimeType: "text/plain",
              sizeBytes: 50,
            },
          ],
        },
        0,
      ),
      projected(
        {
          ...baseItem("a-1", 2),
          type: "assistant_message",
          messageId: MessageId.make("m-2"),
          streaming: false,
          text: "![out](/repo/out.png) and [index.ts](/repo/index.ts)",
        },
        1,
      ),
    ];

    const all = collectThreadAttachments({ visibleTurnItems: rows, workspaceRoot: "/repo" });
    expect(
      filterThreadAttachments(all, { source: "user", category: "all" }).map((i) => i.name),
    ).toEqual(["notes.txt", "photo.png"]);
    expect(
      filterThreadAttachments(all, { source: "assistant", category: "media" }).map((i) => i.name),
    ).toEqual(["out.png"]);
    expect(
      filterThreadAttachments(all, { source: "all", category: "files" }).map((i) => i.name),
    ).toEqual(["index.ts", "notes.txt"]);
  });
});
