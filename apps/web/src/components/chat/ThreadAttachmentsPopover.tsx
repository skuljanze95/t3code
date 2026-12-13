import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  collectThreadAttachments,
  filterThreadAttachments,
  isThreadAttachmentMedia,
  type ThreadAttachmentCategoryFilter,
  type ThreadAttachmentItem,
  type ThreadAttachmentSourceFilter,
} from "@t3tools/client-runtime/thread-attachments";
import type {
  AssetResource,
  ChatFileAttachment,
  ChatImageAttachment,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { videoMimeType } from "@t3tools/shared/video";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  CopyIcon,
  DownloadIcon,
  FileAudioIcon,
  FileTextIcon,
  FilmIcon,
  ImageIcon,
  PaperclipIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { resolveAssetUrl, useAssetUrlState } from "~/assets/assetUrls";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useTheme } from "~/hooks/useTheme";
import { m } from "~/i18n/messages";
import { formatBytes } from "~/lib/formatBytes";
import { useRightPanelStore } from "~/rightPanelStore";
import { assetEnvironment } from "~/state/assets";
import { useTimelineVisibleTurnItems } from "~/state/entities";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { useFileDownload } from "../files/useFileDownload";
import { AttachmentImage } from "../media/AttachmentImage";
import { downloadMedia } from "../media/mediaContent";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { Toggle } from "../ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { openExpandedImagePreview } from "./ExpandedImageDialog";
import { buildAttachmentVideoPreview, resolveMarkdownMediaPreview } from "./ExpandedImagePreview";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { userMessageFileLabel } from "./TimelineUserMessageRow.logic";

interface ThreadAttachmentsPopoverProps {
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot?: string | null | undefined;
}

export const ThreadAttachmentsPopover = memo(function ThreadAttachmentsPopover({
  threadRef,
  workspaceRoot,
}: ThreadAttachmentsPopoverProps) {
  const gt = useGT();
  const threadKey = scopedThreadKey(threadRef);
  const [openThreadKey, setOpenThreadKey] = useState<string | null>(null);
  const isOpen = openThreadKey === threadKey;

  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setOpenThreadKey(next ? threadKey : null);
      }}
    >
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={gt`Thread attachments`}
        side="bottom"
      >
        <PopoverTrigger
          render={
            <Toggle pressed={isOpen} aria-label={gt`Thread attachments`} variant="ghost" size="sm">
              <PaperclipIcon className="size-4" />
            </Toggle>
          }
        />
      </SharedTooltipTrigger>
      <PopoverPopup width="lg" padding="none" align="end">
        {isOpen ? (
          <ThreadAttachmentsPopoverBody
            threadRef={threadRef}
            workspaceRoot={workspaceRoot ?? null}
            onClose={() => setOpenThreadKey(null)}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});

function ThreadAttachmentsPopoverBody({
  threadRef,
  workspaceRoot,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const visibleTurnItems = useTimelineVisibleTurnItems(threadRef);
  const allItems = collectThreadAttachments({ visibleTurnItems, workspaceRoot });
  const [sourceFilter, setSourceFilter] = useState<ThreadAttachmentSourceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<ThreadAttachmentCategoryFilter>("all");

  const hasUser = allItems.some((item) => item.source === "user");
  const hasAssistant = allItems.some((item) => item.source === "assistant");
  const hasMedia = allItems.some(isThreadAttachmentMedia);
  const hasFiles = allItems.some((item) => !isThreadAttachmentMedia(item));

  const effectiveSource = hasUser && hasAssistant ? sourceFilter : "all";
  const effectiveCategory = hasMedia && hasFiles ? categoryFilter : "all";
  const allFilterLabel = gt({ context: "filter: show all attachments" })`All`;
  const filteredItems = filterThreadAttachments(allItems, {
    source: effectiveSource,
    category: effectiveCategory,
  });

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-sm font-medium text-foreground">
            <T>Attachments</T>
          </span>
          {allItems.length > 0 ? (
            <Badge variant="secondary" size="sm">
              {filteredItems.length}
            </Badge>
          ) : null}
        </div>
        {hasUser && hasAssistant ? (
          <ToggleGroup
            aria-label={gt`Filter by sender`}
            variant="segmented"
            value={[effectiveSource]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "all" || next === "user" || next === "assistant") {
                setSourceFilter(next);
              }
            }}
          >
            <ToggleGroupItem value="all">{allFilterLabel}</ToggleGroupItem>
            <ToggleGroupItem value="user">
              {gt({ context: "attachment author: the current user" })`You`}
            </ToggleGroupItem>
            <ToggleGroupItem value="assistant">
              {gt({ context: "attachment author: the AI assistant" })`AI`}
            </ToggleGroupItem>
          </ToggleGroup>
        ) : null}
      </div>

      {hasMedia && hasFiles ? (
        <div className="border-b border-border/50 px-3 py-1.5">
          <ToggleGroup
            aria-label={gt`Filter by type`}
            variant="segmented"
            value={[effectiveCategory]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "all" || next === "media" || next === "files") {
                setCategoryFilter(next);
              }
            }}
          >
            <ToggleGroupItem value="all">{allFilterLabel}</ToggleGroupItem>
            <ToggleGroupItem value="media">
              {gt({ context: "filter: images, videos, and audio" })`Media`}
            </ToggleGroupItem>
            <ToggleGroupItem value="files">
              {gt({ context: "filter: non-media files" })`Files`}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      ) : null}

      {filteredItems.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">
          {allItems.length === 0 ? (
            <T>No attachments in this thread yet.</T>
          ) : (
            <T>No matching attachments.</T>
          )}
        </div>
      ) : (
        <ScrollArea scrollFade className="max-h-96">
          <ul className="flex flex-col gap-0.5 p-1.5" aria-label={gt`Thread attachments`}>
            {filteredItems.map((item) => (
              <ThreadAttachmentRow
                key={item.key}
                item={item}
                threadRef={threadRef}
                workspaceRoot={workspaceRoot}
                onClose={onClose}
              />
            ))}
          </ul>
        </ScrollArea>
      )}
    </div>
  );
}

function attachmentAssetResource(
  attachment: ChatImageAttachment | ChatFileAttachment,
): Extract<AssetResource, { readonly _tag: "attachment" }> {
  return {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType:
      attachment.type === "file"
        ? (videoMimeType(attachment) ?? attachment.mimeType)
        : attachment.mimeType,
  };
}

function previewResourceForItem(item: ThreadAttachmentItem): AssetResource | null {
  if (item.kind !== "image") return null;
  if (item.origin === "attachment") {
    return { _tag: "attachment", attachmentId: item.attachment.id };
  }
  if (item.origin === "markdown-media") {
    return item.resource ?? null;
  }
  if (item.origin === "tool-image") {
    return item.resource;
  }
  return null;
}

function ThreadAttachmentRow({
  item,
  threadRef,
  workspaceRoot,
  onClose,
}: {
  readonly item: ThreadAttachmentItem;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const environmentId = threadRef.environmentId;
  const threadKey = scopedThreadKey(threadRef);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const downloadWorkspaceFile = useFileDownload(environmentId);

  const imageResource = previewResourceForItem(item);
  const assetUrl = useAssetUrlState(environmentId, imageResource);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imageSrc =
    assetUrl._tag === "Success"
      ? assetUrl.url
      : item.origin === "markdown-media"
        ? (item.directUrl ?? null)
        : null;

  const displayName =
    item.origin === "attachment" && item.attachment.type === "file" && !item.htmlRender
      ? userMessageFileLabel(item.attachment, messages)
      : item.name;
  const sourceLabel =
    item.source === "user"
      ? gt({ context: "attachment author: the current user" })`You`
      : gt({ context: "attachment author: the AI assistant" })`AI`;
  const detail =
    item.origin === "attachment"
      ? item.htmlRender
        ? gt`HTML preview`
        : item.attachment.sizeBytes > 0
          ? formatBytes(item.attachment.sizeBytes)
          : null
      : item.origin === "markdown-media"
        ? (item.workspaceRelativePath ?? item.resolvedPath ?? null)
        : item.origin === "markdown-file"
          ? (item.workspaceRelativePath ?? item.filePath)
          : gt`Tool output`;
  const subtitle = detail ? `${sourceLabel} · ${detail}` : sourceLabel;

  const resolveSignedUrl = async (resource: AssetResource): Promise<string | null> => {
    const connection = readPreparedConnection(environmentId);
    if (!connection) {
      toastManager.add({ type: "error", title: gt`The environment is not connected.` });
      return null;
    }
    const result = await createAssetUrl({ environmentId, input: { resource } });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Unable to load ${{ name: displayName }}`,
        description: thrownErrorMessage(error, m) ?? gt`The attachment is unavailable.`,
      });
      return null;
    }
    return resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl);
  };

  const handleCopyPath = (path: string) => {
    void writeTextToClipboard(path).then(
      () => toastManager.add({ type: "success", title: gt`Copied path` }),
      () => toastManager.add({ type: "error", title: gt`Failed to copy path` }),
    );
  };

  const handleDownloadAttachment = (attachment: ChatImageAttachment | ChatFileAttachment) => {
    void resolveSignedUrl(attachmentAssetResource(attachment)).then((url) => {
      if (!url) return;
      return downloadMedia(url, attachment.name).catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`Could not download ${{ name: displayName }}`,
          description: thrownErrorMessage(error, m) ?? gt`The attachment is unavailable.`,
        });
      });
    });
  };

  const handleOpen = () => {
    if (item.origin === "attachment") {
      if (item.kind === "image") {
        const resource: AssetResource = { _tag: "attachment", attachmentId: item.attachment.id };
        const openWithSrc = (src: string) => {
          openExpandedImagePreview(
            threadKey,
            {
              images: [
                {
                  src,
                  name: item.attachment.name,
                  mimeType: item.attachment.mimeType,
                  actionsSource: {
                    kind: "image",
                    name: item.attachment.name,
                    src,
                    asset: { environmentId, resource },
                  },
                },
              ],
              index: 0,
            },
            true,
          );
          onClose();
        };
        if (imageSrc) {
          openWithSrc(imageSrc);
          return;
        }
        void resolveSignedUrl(resource).then((url) => {
          if (url) openWithSrc(url);
        });
        return;
      }

      if (item.kind === "video" && item.attachment.type === "file") {
        const preview = buildAttachmentVideoPreview(environmentId, item.attachment);
        if (preview) {
          openExpandedImagePreview(threadKey, preview, true);
          onClose();
        }
        return;
      }

      if (item.attachment.type === "file") {
        useRightPanelStore
          .getState()
          .openAttachment(
            threadRef,
            item.htmlRender ? { ...item.attachment, htmlRender: true } : item.attachment,
          );
        onClose();
      }
      return;
    }

    if (item.origin === "markdown-media") {
      void resolveMarkdownMediaPreview({
        source: item.href,
        resolvedFilePath: item.resolvedPath,
        cwd: workspaceRoot ?? undefined,
        threadRef,
        httpBaseUrl: readPreparedConnection(environmentId)?.httpBaseUrl,
        createAssetUrl,
        onOpenFile: (path) => useRightPanelStore.getState().openFile(threadRef, path),
      }).then(
        (preview) => {
          if (preview) {
            openExpandedImagePreview(threadKey, preview, true);
            onClose();
          }
        },
        (error: unknown) => {
          toastManager.add({
            type: "error",
            title: gt`Unable to open ${{ name: displayName }}`,
            description:
              thrownErrorMessage(error, m) ??
              gt`The file could not be loaded. It may have been moved or deleted.`,
          });
        },
      );
      return;
    }

    if (item.origin === "markdown-file") {
      if (item.workspaceRelativePath !== null) {
        useRightPanelStore.getState().openFile(threadRef, item.workspaceRelativePath, item.line);
        onClose();
        return;
      }
      if (downloadWorkspaceFile && workspaceRoot) {
        downloadWorkspaceFile(workspaceRoot, item.filePath);
        return;
      }
      handleCopyPath(item.filePath);
      return;
    }

    const openToolImage = (src: string) => {
      openExpandedImagePreview(
        threadKey,
        {
          images: [
            {
              src,
              name: item.name,
              actionsSource: {
                kind: "image",
                name: item.name,
                src,
                asset: { environmentId, resource: item.resource },
              },
            },
          ],
          index: 0,
        },
        true,
      );
      onClose();
    };
    if (imageSrc) {
      openToolImage(imageSrc);
      return;
    }
    void resolveSignedUrl(item.resource).then((url) => {
      if (url) openToolImage(url);
    });
  };

  const iconPath =
    item.origin === "markdown-file"
      ? item.filePath
      : item.origin === "attachment"
        ? item.attachment.name
        : item.name;

  return (
    <li className="flex items-center gap-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-accent/60">
      <button
        type="button"
        onClick={handleOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/40">
          {item.kind === "image" && imageSrc && failedSrc !== imageSrc ? (
            <AttachmentImage
              name={displayName}
              mimeType={
                item.origin === "attachment"
                  ? item.attachment.mimeType
                  : item.origin === "markdown-media"
                    ? item.mimeType
                    : undefined
              }
              src={imageSrc}
              alt=""
              decoding="async"
              loading="lazy"
              onError={() => setFailedSrc(imageSrc)}
              className="size-full object-cover"
            />
          ) : item.kind === "image" ? (
            <ImageIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : item.kind === "video" ? (
            <FilmIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : item.kind === "audio" ? (
            <FileAudioIcon aria-hidden className="size-4 text-muted-foreground" />
          ) : (
            <PierreEntryIcon pathValue={iconPath} kind="file" theme={resolvedTheme} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{displayName}</span>
          <span className="block truncate text-xs text-muted-foreground tabular-nums">
            {subtitle}
          </span>
        </span>
      </button>

      {item.origin === "attachment" ? (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Download ${{ name: displayName }}`}
              onClick={() => handleDownloadAttachment(item.attachment)}
            />
          }
          label={
            <T>
              Download <Var>{displayName}</Var>
            </T>
          }
        >
          <DownloadIcon />
        </SharedTooltipTrigger>
      ) : item.origin === "markdown-media" && item.workspaceRelativePath !== null ? (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Open ${{ name: displayName }} in files`}
              onClick={() => {
                if (item.workspaceRelativePath === null) return;
                useRightPanelStore.getState().openFile(threadRef, item.workspaceRelativePath);
                onClose();
              }}
            />
          }
          label={<T>Open in files</T>}
        >
          <FileTextIcon />
        </SharedTooltipTrigger>
      ) : item.origin === "markdown-file" ||
        (item.origin === "markdown-media" && item.resolvedPath !== undefined) ? (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Copy path for ${{ name: displayName }}`}
              onClick={() =>
                handleCopyPath(
                  item.origin === "markdown-file"
                    ? (item.workspaceRelativePath ?? item.filePath)
                    : (item.resolvedPath ?? item.href),
                )
              }
            />
          }
          label={<T>Copy path</T>}
        >
          <CopyIcon />
        </SharedTooltipTrigger>
      ) : null}
    </li>
  );
}
