import { useCallback } from "react";
import { useDevicePreferences } from "@/hooks/useDevicePreferences";
import type { Attachment } from "@/types/proto/api/attachment_service_pb";
import { getAttachmentThumbnailUrl, getAttachmentType, getAttachmentUrl, isMotionAttachment } from "@/utils/attachment";
import { extractAttachmentUIDFromName, parseManagedAttachmentImageURL } from "@/utils/managed-attachment";
import { buildAttachmentVisualItems, type PreviewMediaItem } from "@/utils/media-item";

interface UseMemoHandlersOptions {
  readonly: boolean;
  openEditor: () => void;
  openPreview: (items: string | string[] | PreviewMediaItem[], index?: number) => void;
  attachments?: readonly Attachment[];
  galleryPreviewItems?: readonly PreviewMediaItem[];
}

interface InlinePreviewEntry {
  element: HTMLImageElement;
  item: PreviewMediaItem;
}

const buildAttachmentLookup = (attachments: readonly Attachment[]) => {
  const byUrl = new Map<string, PreviewMediaItem>();
  const byUid = new Map<string, PreviewMediaItem>();
  if (attachments.length === 0) {
    return { byUrl, byUid };
  }

  const visualAttachments = attachments.filter(
    (attachment) => getAttachmentType(attachment) === "image/*" || isMotionAttachment(attachment),
  );
  if (visualAttachments.length === 0) {
    return { byUrl, byUid };
  }

  for (const visualItem of buildAttachmentVisualItems(visualAttachments)) {
    if (visualItem.kind !== "image" && visualItem.kind !== "motion") {
      continue;
    }
    for (const attachment of visualItem.attachments) {
      const url = getAttachmentUrl(attachment);
      if (url && !byUrl.has(url)) {
        byUrl.set(url, visualItem.previewItem);
      }
      const thumbUrl = getAttachmentThumbnailUrl(attachment);
      if (thumbUrl && !byUrl.has(thumbUrl)) {
        byUrl.set(thumbUrl, visualItem.previewItem);
      }
      const uid = extractAttachmentUIDFromName(attachment.name);
      if (uid && !byUid.has(uid)) {
        byUid.set(uid, visualItem.previewItem);
      }
    }
  }

  return { byUrl, byUid };
};

export const collectInlinePreviewEntries = (contentRoot: ParentNode, attachments: readonly Attachment[] = []): InlinePreviewEntry[] => {
  const { byUrl, byUid } = buildAttachmentLookup(attachments);
  const usedIds = new Set<string>();
  const entries: InlinePreviewEntry[] = [];

  for (const element of contentRoot.querySelectorAll("img")) {
    if (element.closest("a")) continue;
    const src = element.getAttribute("src");
    if (!src) continue;

    const uid = parseManagedAttachmentImageURL(src);
    const matched = byUrl.get(src) ?? (uid ? byUid.get(uid) : undefined);
    let item: PreviewMediaItem;
    if (matched) {
      const id = usedIds.has(matched.id) ? `${matched.id}#${entries.length}` : matched.id;
      item = id === matched.id ? matched : { ...matched, id };
    } else {
      const id = usedIds.has(src) ? `${src}#${entries.length}` : src;
      item = {
        id,
        kind: "image",
        sourceUrl: src,
        posterUrl: src,
        filename: element.getAttribute("alt")?.trim() || "Image",
      };
    }

    usedIds.add(item.id);
    entries.push({ element, item });
  }

  return entries;
};

export const collectInlinePreviewItems = (contentRoot: ParentNode, attachments: readonly Attachment[] = []): PreviewMediaItem[] =>
  collectInlinePreviewEntries(contentRoot, attachments).map((entry) => entry.item);

export const mergePreviewItems = (
  inlineItems: readonly PreviewMediaItem[],
  galleryItems: readonly PreviewMediaItem[],
): PreviewMediaItem[] => {
  if (inlineItems.length === 0) return [...galleryItems];
  if (galleryItems.length === 0) return [...inlineItems];
  const inlineIds = new Set(inlineItems.map((item) => item.id));
  return [...inlineItems, ...galleryItems.filter((item) => !inlineIds.has(item.id))];
};

export const useMemoHandlers = (options: UseMemoHandlersOptions) => {
  const { readonly, openEditor, openPreview, attachments = [], galleryPreviewItems = [] } = options;
  const { doubleClickEdit } = useDevicePreferences();

  const handleMemoContentClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || e.ctrlKey) return;
      const targetEl = e.target as HTMLElement;
      if (targetEl.tagName === "IMG") {
        const linkElement = targetEl.closest("a");
        if (linkElement) return; // If image is inside a link, don't show preview
        const imgUrl = targetEl.getAttribute("src");
        if (!imgUrl) return;

        const contentRoot = targetEl.closest("[data-memo-content]") ?? (e.currentTarget as ParentNode | null);
        if (contentRoot && typeof contentRoot.querySelectorAll === "function") {
          const inlineEntries = collectInlinePreviewEntries(contentRoot, attachments);
          const clickedIndex = inlineEntries.findIndex((entry) => entry.element === targetEl);
          if (clickedIndex >= 0) {
            const allItems = mergePreviewItems(
              inlineEntries.map((entry) => entry.item),
              galleryPreviewItems,
            );
            openPreview(allItems, clickedIndex);
            return;
          }
        }

        openPreview(imgUrl);
      }
    },
    [attachments, galleryPreviewItems, openPreview],
  );

  const handleMemoContentDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (readonly) return;
      if (doubleClickEdit) {
        e.preventDefault();
        openEditor();
      }
    },
    [readonly, openEditor, doubleClickEdit],
  );

  return { handleMemoContentClick, handleMemoContentDoubleClick };
};
