import {
  ChatAttachmentId,
  type AssetResource,
  type ChatAttachment,
  type ChatFileAttachment,
  type ChatImageAttachment,
  type OrchestrationV2ProjectedTurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { imageMimeType } from "@t3tools/shared/image";
import { extractMarkdownLinks, resolveMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import {
  fileBasename,
  isWindowsAbsolutePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import { htmlRenderFromToolItem, sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { videoMimeType } from "@t3tools/shared/video";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { resolveMediaSource, type MediaSourceResource } from "./mediaSource.ts";
import { turnItemOutputImages } from "./work-log/itemDetail.ts";

export type ThreadAttachmentSource = "user" | "assistant";
export type ThreadAttachmentKind = "image" | "video" | "audio" | "file";
export type ThreadAttachmentSourceFilter = "all" | ThreadAttachmentSource;
export type ThreadAttachmentCategoryFilter = "all" | "media" | "files";

interface ThreadAttachmentBase {
  readonly key: string;
  readonly source: ThreadAttachmentSource;
  readonly kind: ThreadAttachmentKind;
  readonly name: string;
  readonly createdAt: string;
}

export type ThreadAttachmentItem =
  | (ThreadAttachmentBase & {
      readonly origin: "attachment";
      readonly attachment: ChatImageAttachment | ChatFileAttachment;
      readonly htmlRender?: true;
    })
  | (ThreadAttachmentBase & {
      readonly origin: "markdown-media";
      readonly kind: "image" | "video";
      readonly href: string;
      readonly resolvedPath?: string;
      readonly workspaceRelativePath: string | null;
      readonly directUrl?: string;
      readonly resource?: MediaSourceResource;
      readonly srcFragment: string;
      readonly mimeType: string;
    })
  | (ThreadAttachmentBase & {
      readonly origin: "markdown-file";
      readonly kind: "audio" | "file";
      readonly href: string;
      readonly filePath: string;
      readonly workspaceRelativePath: string | null;
      readonly line?: number;
    })
  | (ThreadAttachmentBase & {
      readonly origin: "tool-image";
      readonly kind: "image";
      readonly resource: Extract<AssetResource, { readonly _tag: "tool-output-image" }>;
      readonly toolName?: string;
    });

export interface CollectThreadAttachmentsInput {
  readonly visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly workspaceRoot?: string | null | undefined;
}

const decodeAttachmentId = Schema.decodeUnknownOption(ChatAttachmentId);

function classifyChatAttachmentKind(
  attachment: ChatImageAttachment | ChatFileAttachment,
): ThreadAttachmentKind {
  if (attachment.type === "image" || imageMimeType(attachment) !== null) return "image";
  if (videoMimeType(attachment) !== null) return "video";
  if (filePreviewKind(attachment) === "audio") return "audio";
  return "file";
}

function canonicalPathKey(path: string): string {
  const normalized = isWindowsAbsolutePath(path) ? path.replaceAll("\\", "/").toLowerCase() : path;
  return `path:${normalized}`;
}

function isKnownAttachment(
  attachment: ChatAttachment,
): attachment is ChatImageAttachment | ChatFileAttachment {
  return attachment.type === "image" || attachment.type === "file";
}

function toolImageDisplayName(toolName: string | null, index: number, total: number): string {
  const base = toolName?.trim() || "image";
  return total > 1 ? `${base} (${index + 1})` : base;
}

export function isThreadAttachmentMedia(item: Pick<ThreadAttachmentItem, "kind">): boolean {
  return item.kind !== "file";
}

export function filterThreadAttachments(
  items: ReadonlyArray<ThreadAttachmentItem>,
  filter: {
    readonly source: ThreadAttachmentSourceFilter;
    readonly category: ThreadAttachmentCategoryFilter;
  },
): ReadonlyArray<ThreadAttachmentItem> {
  return items.filter((item) => {
    if (filter.source !== "all" && item.source !== filter.source) return false;
    if (filter.category === "media" && !isThreadAttachmentMedia(item)) return false;
    if (filter.category === "files" && isThreadAttachmentMedia(item)) return false;
    return true;
  });
}

export function collectThreadAttachments(
  input: CollectThreadAttachmentsInput,
): ReadonlyArray<ThreadAttachmentItem> {
  const workspaceRoot = input.workspaceRoot ?? undefined;
  const items: ThreadAttachmentItem[] = [];
  const indexByKey = new Map<string, number>();

  const add = (item: ThreadAttachmentItem) => {
    const existingIndex = indexByKey.get(item.key);
    if (existingIndex === undefined) {
      indexByKey.set(item.key, items.length);
      items.push(item);
      return;
    }
    const existing = items[existingIndex];
    if (existing?.origin === "markdown-file" && item.origin === "markdown-media") {
      items[existingIndex] = item;
    }
  };

  const addChatAttachments = (
    attachments: ReadonlyArray<ChatAttachment> | undefined,
    source: ThreadAttachmentSource,
    createdAt: string,
  ) => {
    if (!attachments) return;
    for (const attachment of attachments) {
      if (!isKnownAttachment(attachment)) continue;
      add({
        origin: "attachment",
        key: `attachment:${attachment.id}`,
        source,
        kind: classifyChatAttachmentKind(attachment),
        name: attachment.name,
        createdAt,
        attachment,
      });
    }
  };

  const collectMarkdown = (text: string, threadId: ThreadId, createdAt: string) => {
    if (!text.includes("](")) return;
    for (const link of extractMarkdownLinks(text)) {
      if (link.image) {
        const media = resolveMediaSource(link.href, {
          threadId,
          workspaceRoot,
          imageEmbed: true,
        });
        if (media !== null && media.access !== "unavailable") {
          const isNonMediaLocalFile =
            media.access === "environment" && mediaKindFromPath(media.resource.path) === null;
          if (!isNonMediaLocalFile) {
            const key =
              media.access === "environment"
                ? canonicalPathKey(media.resource.path)
                : `url:${media.uri}`;
            const name = media.name !== media.kind ? media.name : link.label || media.name;
            add({
              origin: "markdown-media",
              key,
              source: "assistant",
              kind: media.kind,
              name,
              createdAt,
              href: link.href,
              ...(media.access === "environment"
                ? {
                    resolvedPath: media.resource.path,
                    resource: media.resource,
                    workspaceRelativePath: workspaceRelativeFilePath(
                      media.resource.path,
                      workspaceRoot,
                    ),
                  }
                : {
                    directUrl: media.uri,
                    workspaceRelativePath: null,
                  }),
              srcFragment: media.srcFragment,
              mimeType: media.mimeType,
            });
            continue;
          }
        }
      }

      const fileLink = resolveMarkdownFileLink(link.href, workspaceRoot);
      if (fileLink === null) continue;
      const filePath = fileLink.position.path;
      if (filePath.endsWith("/") || filePath.endsWith("\\")) continue;
      const basename = fileBasename(filePath);
      if (!basename) continue;

      const mediaKind = mediaKindFromPath(filePath);
      if (mediaKind === "image" || mediaKind === "video") {
        const media = resolveMediaSource(link.href, {
          threadId,
          workspaceRoot,
          resolvedFilePath: filePath,
        });
        if (media !== null && media.access === "environment") {
          add({
            origin: "markdown-media",
            key: canonicalPathKey(filePath),
            source: "assistant",
            kind: media.kind,
            name: basename,
            createdAt,
            href: link.href,
            resolvedPath: media.resource.path,
            resource: media.resource,
            workspaceRelativePath: workspaceRelativeFilePath(filePath, workspaceRoot),
            srcFragment: media.srcFragment,
            mimeType: media.mimeType,
          });
          continue;
        }
      }

      add({
        origin: "markdown-file",
        key: canonicalPathKey(filePath),
        source: "assistant",
        kind: mediaKind === "audio" ? "audio" : "file",
        name: basename,
        createdAt,
        href: link.href,
        filePath,
        workspaceRelativePath: workspaceRelativeFilePath(filePath, workspaceRoot),
        ...(fileLink.position.line !== undefined ? { line: fileLink.position.line } : {}),
      });
    }
  };

  for (const row of input.visibleTurnItems) {
    const { item } = row;
    const createdAt = DateTime.formatIso(item.startedAt ?? item.updatedAt);

    if (item.type === "user_message") {
      addChatAttachments(item.attachments, "user", createdAt);
      continue;
    }

    if (item.type === "user_input_request") {
      if (item.questionAnswer) {
        for (const attachments of Object.values(item.questionAnswer.attachmentsByQuestionId)) {
          addChatAttachments(attachments, "user", createdAt);
        }
      }
      continue;
    }

    if (item.type === "assistant_message") {
      addChatAttachments(item.attachments, "assistant", createdAt);
      collectMarkdown(item.text, row.sourceThreadId, createdAt);
      continue;
    }

    if (item.type === "dynamic_tool") {
      if (item.status === "completed") {
        const htmlRender = htmlRenderFromToolItem(item);
        if (htmlRender !== undefined) {
          const id = decodeAttachmentId(htmlRender.attachmentId);
          if (Option.isSome(id)) {
            const fileName = htmlRenderFileName(htmlRender.title);
            add({
              origin: "attachment",
              key: `attachment:${id.value}`,
              source: "assistant",
              kind: "file",
              name: htmlRender.title.trim() || fileName,
              createdAt,
              htmlRender: true,
              attachment: {
                type: "file",
                id: id.value,
                name: fileName,
                mimeType: "text/html",
                sizeBytes: 0,
              },
            });
          }
        }
        const sentMessage = sentMessageFromToolItem(item);
        if (sentMessage !== undefined) {
          collectMarkdown(sentMessage, row.sourceThreadId, createdAt);
        }
      }

      const outputImages = turnItemOutputImages(item);
      for (const [index, resource] of outputImages.entries()) {
        add({
          origin: "tool-image",
          key: `tool-image:${resource.threadId}:${resource.itemId}:${resource.index}`,
          source: "assistant",
          kind: "image",
          name: toolImageDisplayName(item.toolName, index, outputImages.length),
          createdAt,
          resource,
          ...(item.toolName ? { toolName: item.toolName } : {}),
        });
      }
    }
  }

  return items.reverse();
}
