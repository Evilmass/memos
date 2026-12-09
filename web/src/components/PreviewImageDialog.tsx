import { Button, Dialog } from "@usememos/ui";
import { ChevronLeft, ChevronRight, Download, InfoIcon, PaletteIcon, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { DrawingViewer, isDrawingFilename } from "@/components/DrawingSheet";
import MediaMetadataDetails from "@/components/MediaMetadataDetails";
import MotionPhotoPreview from "@/components/MotionPhotoPreview";
import { useHistoryBackDismiss } from "@/hooks/useHistoryBackDismiss";
import useMediaQuery from "@/hooks/useMediaQuery";
import { downloadFileFromUrl } from "@/lib/browser";
import { showErrorToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { Attachment } from "@/types/proto/api/attachment_service_pb";
import type { Memo } from "@/types/proto/api/memo_service_pb";
import { getAttachmentUrl } from "@/utils/attachment";
import { useTranslate } from "@/utils/i18n";
import type { PreviewMediaItem } from "@/utils/media-item";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  imgUrls?: string[];
  items?: PreviewMediaItem[];
  initialIndex?: number;
  drawingContext?: { memo: Pick<Memo, "name" | "attachments">; canEdit: boolean };
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.2;
const DOUBLE_TAP_ZOOM = 2;
const SWIPE_THRESHOLD = 60;
const SWIPE_DIRECTION_RATIO = 1.5;
const SWIPE_EDGE_RESISTANCE = 0.25;
const SWIPE_CLICK_SUPPRESS_DISTANCE = 6;
const BLOB_URL_REVOKE_DELAY_MS = 60_000;
const GENERIC_IMAGE_FILENAME = "image";
const HAS_FILE_EXTENSION_PATTERN = /\.[a-z0-9]{1,8}$/i;

const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/svg+xml": ".svg",
  "image/bmp": ".bmp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/tiff": ".tiff",
};

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
};

interface DownloadTarget {
  itemId: string;
  url: string;
  parsedUrl: URL;
  rawFilename?: string;
  mimeType?: string;
  filename: string;
  hasSpecificName: boolean;
  isDirect: boolean;
}

const isTouchPrimaryDevice = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) {
    return true;
  }
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent;
    if (/Android|iPhone|iPad|iPod/i.test(ua)) {
      return true;
    }
    // iPadOS 13+ reports Macintosh in the UA string while exposing multi-touch points.
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) {
      return true;
    }
  }
  return false;
};

const supportsNativeFileShare = (): boolean =>
  typeof navigator !== "undefined" &&
  typeof navigator.share === "function" &&
  typeof navigator.canShare === "function" &&
  isTouchPrimaryDevice();

const canShareImageFile = (file: File): boolean => {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
};

const isShareAbortError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "name" in error && (error as { name?: unknown }).name === "AbortError";

const normalizeImageMimeType = (mimeType?: string | null): string | undefined => {
  if (!mimeType) {
    return undefined;
  }
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase();
  if (!normalized || normalized === "application/octet-stream") {
    return undefined;
  }
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }
  return normalized.startsWith("image/") ? normalized : undefined;
};

const inferMimeFromFilename = (filename: string): string | undefined => {
  const extension = filename.match(HAS_FILE_EXTENSION_PATTERN)?.[0]?.toLowerCase();
  return extension ? IMAGE_MIME_BY_EXTENSION[extension] : undefined;
};

const dataUrlToBlob = (url: string): Blob => {
  const commaIndex = url.indexOf(",");
  if (commaIndex < 0) {
    throw new Error("Invalid data URL");
  }
  const metadata = url.slice(5, commaIndex);
  const payload = url.slice(commaIndex + 1);
  const isBase64 = /;base64$/i.test(metadata);
  const mimeType =
    metadata
      .replace(/;base64$/i, "")
      .split(";")[0]
      ?.trim() || "application/octet-stream";

  if (isBase64) {
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(payload)], { type: mimeType });
};

const parseDownloadUrl = (url: string): URL | null => {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "blob:" || parsed.protocol === "data:") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

const extractFilenameFromUrl = (parsed: URL): string | undefined => {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }
  const segment = parsed.pathname.split("/").filter(Boolean).pop();
  if (!segment) {
    return undefined;
  }
  try {
    return decodeURIComponent(segment).trim() || undefined;
  } catch {
    return segment.trim() || undefined;
  }
};

const inferExtensionFromMime = (mimeType?: string): string | undefined => {
  if (!mimeType) {
    return undefined;
  }
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase();
  return normalized ? IMAGE_EXTENSION_BY_MIME[normalized] : undefined;
};

const inferExtensionFromDataUrl = (url: string): string | undefined => {
  const match = /^data:([^;,]+)/i.exec(url);
  return inferExtensionFromMime(match?.[1]);
};

const sanitizeFilename = (name: string): string => name.replace(/[/\\]+/g, "_").trim();

const resolveDownloadFilename = (
  rawFilename: string | undefined,
  parsed: URL,
  mimeType?: string,
): { filename: string; hasSpecificName: boolean } => {
  const cleaned = rawFilename ? sanitizeFilename(rawFilename) : "";
  const urlFilename = extractFilenameFromUrl(parsed);
  const safeUrlFilename = urlFilename ? sanitizeFilename(urlFilename) : undefined;
  const urlExtension =
    safeUrlFilename && HAS_FILE_EXTENSION_PATTERN.test(safeUrlFilename)
      ? safeUrlFilename.match(HAS_FILE_EXTENSION_PATTERN)?.[0]
      : undefined;
  const inferredExtension =
    urlExtension ?? inferExtensionFromMime(mimeType) ?? (parsed.protocol === "data:" ? inferExtensionFromDataUrl(parsed.href) : undefined);

  if (cleaned && cleaned.toLowerCase() !== GENERIC_IMAGE_FILENAME) {
    const filename = HAS_FILE_EXTENSION_PATTERN.test(cleaned) || !inferredExtension ? cleaned : `${cleaned}${inferredExtension}`;
    return { filename, hasSpecificName: true };
  }

  if (safeUrlFilename && HAS_FILE_EXTENSION_PATTERN.test(safeUrlFilename)) {
    return { filename: safeUrlFilename, hasSpecificName: true };
  }

  return {
    filename: inferredExtension ? `${GENERIC_IMAGE_FILENAME}${inferredExtension}` : GENERIC_IMAGE_FILENAME,
    hasSpecificName: false,
  };
};

const resolveDownloadTarget = (item: PreviewMediaItem | undefined): DownloadTarget | null => {
  if (!item || item.kind === "video") {
    return null;
  }
  const primaryAttachment = item.attachments?.[0];
  const rawUrl = item.kind === "motion" ? (primaryAttachment ? getAttachmentUrl(primaryAttachment) : item.posterUrl) : item.sourceUrl;
  const parsedUrl = parseDownloadUrl(rawUrl);
  if (!parsedUrl) {
    return null;
  }
  const rawFilename = primaryAttachment?.filename || item.filename;
  const mimeType = primaryAttachment?.type;
  const { filename, hasSpecificName } = resolveDownloadFilename(rawFilename, parsedUrl, mimeType);
  const isDirect = parsedUrl.protocol === "blob:" || parsedUrl.protocol === "data:" || parsedUrl.origin === window.location.origin;

  return {
    itemId: item.id,
    url: rawUrl,
    parsedUrl,
    rawFilename,
    mimeType,
    filename,
    hasSpecificName,
    isDirect,
  };
};

const buildImageFile = (blob: Blob, target: DownloadTarget, contentTypeHeader?: string | null): File => {
  const resolvedMime =
    normalizeImageMimeType(blob.type) ??
    normalizeImageMimeType(contentTypeHeader) ??
    normalizeImageMimeType(target.mimeType) ??
    inferMimeFromFilename(target.filename) ??
    "image/jpeg";
  const { filename } = resolveDownloadFilename(target.rawFilename, target.parsedUrl, resolvedMime);
  return new File([blob], filename, { type: resolvedMime });
};

const loadImageFile = async (target: DownloadTarget, signal?: AbortSignal): Promise<File> => {
  if (target.parsedUrl.protocol === "data:") {
    return buildImageFile(dataUrlToBlob(target.url), target);
  }
  const fetchOptions: RequestInit = {};
  if (signal) {
    fetchOptions.signal = signal;
  }
  if (target.parsedUrl.origin === window.location.origin) {
    fetchOptions.credentials = "same-origin";
  }
  const response = await fetch(target.url, fetchOptions);
  if (!response.ok) {
    throw new Error(`Failed to fetch image (${response.status})`);
  }
  const blob = await response.blob();
  return buildImageFile(blob, target, response.headers.get("content-type"));
};

const isInteractivePreviewTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && Boolean(target.closest('video, button, [role="button"], a, input, select, textarea'));

const clampZoom = (scale: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));

interface PanOffset {
  x: number;
  y: number;
}

const NO_PAN: PanOffset = { x: 0, y: 0 };

const clampPan = (offset: number, max: number) => Math.min(max, Math.max(-max, offset));

// The image is centered in the surface's content box, so each axis clamps to half of its overflow.
const clampPanOffset = (offset: PanOffset, scale: number, image: HTMLImageElement | null, surface: HTMLDivElement | null): PanOffset => {
  if (!image || !surface) {
    return offset;
  }
  const style = window.getComputedStyle(surface);
  const contentWidth = surface.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
  const contentHeight = surface.clientHeight - (Number.parseFloat(style.paddingTop) || 0) - (Number.parseFloat(style.paddingBottom) || 0);
  const maxX = Math.max(0, (image.offsetWidth * scale - contentWidth) / 2);
  const maxY = Math.max(0, (image.offsetHeight * scale - contentHeight) / 2);
  return { x: clampPan(offset.x, maxX), y: clampPan(offset.y, maxY) };
};

interface PinchGesture {
  startCenterX: number;
  startCenterY: number;
  startDistance: number;
  startMidpointX: number;
  startMidpointY: number;
  startScale: number;
  startPan: PanOffset;
}

interface SwipeGesture {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
}

const distanceBetween = (first: { x: number; y: number }, second: { x: number; y: number }) =>
  Math.hypot(first.x - second.x, first.y - second.y);

function PreviewImageDialog({ open, onOpenChange, imgUrls = [], items, initialIndex = 0, drawingContext }: Props) {
  const t = useTranslate();
  const sm = useMediaQuery("sm");
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [zoomScale, setZoomScale] = useState(MIN_ZOOM);
  const [annotation, setAnnotation] = useState<Attachment>();
  const [showDetails, setShowDetails] = useState(false);
  const [panOffset, setPanOffset] = useState<PanOffset>(NO_PAN);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isInteracting, setIsInteracting] = useState(false);
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panDragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);
  const swipeRef = useRef<SwipeGesture | null>(null);
  const swipeTargetRef = useRef<HTMLElement | null>(null);
  const suppressBackdropClickRef = useRef(false);
  const downloadTargetRef = useRef<DownloadTarget | null>(null);
  const preparedShareFileRef = useRef<{ key: string; file: File } | null>(null);
  const prepareSharePromiseRef = useRef<{ key: string; promise: Promise<File | null> } | null>(null);
  const previewItems = useMemo(
    () => items ?? imgUrls.map((url) => ({ id: url, kind: "image" as const, sourceUrl: url, posterUrl: url, filename: "Image" })),
    [imgUrls, items],
  );

  useEffect(() => {
    if (open) {
      setCurrentIndex(initialIndex);
      setShowDetails(false);
    }
    suppressBackdropClickRef.current = false;
  }, [initialIndex, open]);

  const itemCount = previewItems.length;
  const safeIndex = Math.max(0, Math.min(currentIndex, itemCount - 1));
  const currentItem = previewItems[safeIndex];
  const annotationSource =
    drawingContext?.canEdit && currentItem?.kind === "image"
      ? drawingContext.memo.attachments.find(
          (attachment) =>
            !attachment.externalLink &&
            !attachment.motionMedia &&
            attachment.type.startsWith("image/") &&
            !isDrawingFilename(attachment.filename) &&
            (attachment.name === currentItem.id || getAttachmentUrl(attachment) === currentItem.sourceUrl),
        )
      : undefined;
  const hasMultiple = itemCount > 1;
  const isImagePreview = currentItem?.kind === "image";
  const isMotionPreview = currentItem?.kind === "motion";
  const downloadTarget = useMemo(() => resolveDownloadTarget(currentItem), [currentItem]);
  downloadTargetRef.current = downloadTarget;
  const downloadKey = downloadTarget ? `${downloadTarget.itemId}\0${downloadTarget.url}` : null;
  const shouldUseWebShare = supportsNativeFileShare();
  const isDownloading = downloadTarget !== null && downloadingItemId === downloadTarget.itemId;
  const downloadAriaLabel = downloadTarget?.hasSpecificName
    ? t("common.download-name", { name: downloadTarget.filename })
    : t("common.download");
  const showPhotoBottomBar = isImagePreview || (isMotionPreview && downloadTarget !== null);
  const canGoPrevious = safeIndex > 0;
  const canGoNext = safeIndex < itemCount - 1;
  const zoomPercent = Math.round(zoomScale * 100);
  const isZoomed = zoomScale > MIN_ZOOM;

  useEffect(() => {
    const drag = panDragRef.current;
    if (drag && imageRef.current?.hasPointerCapture?.(drag.pointerId)) {
      imageRef.current.releasePointerCapture(drag.pointerId);
    }
    const swipe = swipeRef.current;
    if (swipe && swipeTargetRef.current?.hasPointerCapture?.(swipe.pointerId)) {
      swipeTargetRef.current.releasePointerCapture(swipe.pointerId);
    }
    panDragRef.current = null;
    pointersRef.current.clear();
    pinchRef.current = null;
    swipeRef.current = null;
    swipeTargetRef.current = null;
    setZoomScale(MIN_ZOOM);
    setAnnotation(undefined);
    setPanOffset(NO_PAN);
    setSwipeOffset(0);
    setIsInteracting(false);
  }, [currentItem?.id, open]);

  useEffect(() => {
    if (!open || !downloadKey || !shouldUseWebShare) {
      preparedShareFileRef.current = null;
      prepareSharePromiseRef.current = null;
      return;
    }
    const target = downloadTargetRef.current;
    if (!target) {
      return;
    }
    if (preparedShareFileRef.current?.key === downloadKey) {
      return;
    }
    preparedShareFileRef.current = null;

    // Prepare the File upfront on touch devices so navigator.share({ files }) runs synchronously inside
    // the tap gesture on iOS Safari without losing transient activation across an async fetch.
    const controller = new AbortController();
    const promise = loadImageFile(target, controller.signal)
      .then((file) => {
        if (!controller.signal.aborted) {
          preparedShareFileRef.current = { key: downloadKey, file };
        }
        return file;
      })
      .catch(() => null);
    prepareSharePromiseRef.current = { key: downloadKey, promise };

    return () => {
      controller.abort();
      if (prepareSharePromiseRef.current?.key === downloadKey) {
        prepareSharePromiseRef.current = null;
      }
    };
  }, [downloadKey, open, shouldUseWebShare]);

  useEffect(() => {
    if (zoomScale === MIN_ZOOM) {
      panDragRef.current = null;
      if (!pinchRef.current) {
        setIsInteracting(false);
      }
    }
    setPanOffset((current) => {
      if (zoomScale === MIN_ZOOM) {
        return NO_PAN;
      }
      return clampPanOffset(current, zoomScale, imageRef.current, surfaceRef.current);
    });
  }, [zoomScale]);

  const handleBackDismiss = () => onOpenChange(false);
  const releaseBackGuard = useHistoryBackDismiss(open && itemCount > 0, handleBackDismiss);
  const handleClose = () => {
    releaseBackGuard();
    onOpenChange(false);
  };
  const handlePrevious = () => {
    setCurrentIndex((prev) => Math.max(prev - 1, 0));
  };
  const handleNext = () => {
    setCurrentIndex((prev) => Math.min(prev + 1, itemCount - 1));
  };
  // The dialog popup stops arrow keys from reaching the document, so navigation listens on the popup itself.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      handlePrevious();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      handleNext();
    }
  };

  const updateZoom = (nextScale: number) => {
    setZoomScale(clampZoom(nextScale));
  };
  const resetZoom = () => setZoomScale(MIN_ZOOM);
  const handleZoomIn = () => updateZoom(zoomScale + ZOOM_STEP);
  const handleZoomOut = () => updateZoom(zoomScale - ZOOM_STEP);
  const fallbackDownload = (target: DownloadTarget, fetchedFile?: File) => {
    if (target.isDirect) {
      downloadFileFromUrl(target.url, fetchedFile?.name ?? target.filename);
      return;
    }
    if (fetchedFile) {
      const objectUrl = URL.createObjectURL(fetchedFile);
      downloadFileFromUrl(objectUrl, fetchedFile.name);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), BLOB_URL_REVOKE_DELAY_MS);
      return;
    }
    const opened = window.open(target.url, "_blank", "noopener,noreferrer");
    if (!opened) {
      showErrorToast(t("common.error-occurred"));
    }
  };

  const handleDownload = async () => {
    if (!downloadTarget || downloadingItemId === downloadTarget.itemId) {
      return;
    }
    const target = downloadTarget;
    const key = `${target.itemId}\0${target.url}`;

    if (shouldUseWebShare) {
      let preparedFile = preparedShareFileRef.current?.key === key ? preparedShareFileRef.current.file : null;
      if (!preparedFile && target.parsedUrl.protocol === "data:") {
        try {
          preparedFile = buildImageFile(dataUrlToBlob(target.url), target);
          preparedShareFileRef.current = { key, file: preparedFile };
        } catch {
          preparedFile = null;
        }
      }

      if (preparedFile) {
        if (canShareImageFile(preparedFile)) {
          try {
            // Pass only `files` so iOS presents the single-image "Save Image" action to Photos.
            await navigator.share({ files: [preparedFile] });
            return;
          } catch (error) {
            if (isShareAbortError(error)) {
              return;
            }
          }
        }
        fallbackDownload(target, preparedFile);
        return;
      }

      setDownloadingItemId(target.itemId);
      try {
        const pendingPromise = prepareSharePromiseRef.current?.key === key ? prepareSharePromiseRef.current.promise : null;
        const file = (pendingPromise ? await pendingPromise : null) ?? (await loadImageFile(target));
        preparedShareFileRef.current = { key, file };

        if (canShareImageFile(file)) {
          try {
            await navigator.share({ files: [file] });
            return;
          } catch (error) {
            if (isShareAbortError(error)) {
              return;
            }
          }
        }
        fallbackDownload(target, file);
      } catch {
        fallbackDownload(target);
      } finally {
        setDownloadingItemId((current) => (current === target.itemId ? null : current));
      }
      return;
    }

    if (target.isDirect) {
      downloadFileFromUrl(target.url, target.filename);
      return;
    }

    setDownloadingItemId(target.itemId);
    try {
      const file = await loadImageFile(target);
      fallbackDownload(target, file);
    } catch {
      fallbackDownload(target);
    } finally {
      setDownloadingItemId((current) => (current === target.itemId ? null : current));
    }
  };
  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (isImagePreview) {
      event.preventDefault();
      updateZoom(zoomScale + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP));
    }
  };
  const handleDoubleClick = () => setZoomScale((scale) => (scale === MIN_ZOOM ? DOUBLE_TAP_ZOOM : MIN_ZOOM));

  const startPan = (pointerId: number, point: { x: number; y: number }) => {
    panDragRef.current = { pointerId, startX: point.x, startY: point.y, originX: panOffset.x, originY: panOffset.y };
    setIsInteracting(true);
  };

  const startPinch = () => {
    const [first, second] = [...pointersRef.current.values()];
    // The untransformed wrapper shares the image's layout center, which the pan offset is measured from.
    const rect = imageRef.current?.parentElement?.getBoundingClientRect();
    const startCenterX = rect ? rect.left + rect.width / 2 : 0;
    const startCenterY = rect ? rect.top + rect.height / 2 : 0;
    pinchRef.current = {
      startCenterX,
      startCenterY,
      startDistance: distanceBetween(first, second),
      startMidpointX: (first.x + second.x) / 2 - startCenterX,
      startMidpointY: (first.y + second.y) / 2 - startCenterY,
      startScale: zoomScale,
      startPan: panOffset,
    };
    panDragRef.current = null;
    swipeRef.current = null;
    swipeTargetRef.current = null;
    setSwipeOffset(0);
    setIsInteracting(true);
  };

  const updatePinch = () => {
    const pinch = pinchRef.current;
    const [first, second] = [...pointersRef.current.values()];
    if (!pinch || !first || !second) {
      return;
    }
    const nextScale = clampZoom(pinch.startScale * (distanceBetween(first, second) / pinch.startDistance));
    if (nextScale === MIN_ZOOM) {
      setZoomScale(MIN_ZOOM);
      setPanOffset(NO_PAN);
      return;
    }
    // Anchor the image point under the moving midpoint as the fingers scale it.
    const ratio = nextScale / pinch.startScale;
    const midpointX = (first.x + second.x) / 2 - pinch.startCenterX;
    const midpointY = (first.y + second.y) / 2 - pinch.startCenterY;
    const next = {
      x: midpointX - (pinch.startMidpointX - pinch.startPan.x) * ratio,
      y: midpointY - (pinch.startMidpointY - pinch.startPan.y) * ratio,
    };
    setPanOffset(clampPanOffset(next, nextScale, imageRef.current, surfaceRef.current));
    setZoomScale(nextScale);
  };

  const applySwipeOffset = (rawDeltaX: number) => {
    const dampedDeltaX = (rawDeltaX > 0 && !canGoPrevious) || (rawDeltaX < 0 && !canGoNext) ? rawDeltaX * SWIPE_EDGE_RESISTANCE : rawDeltaX;
    setSwipeOffset(dampedDeltaX);
  };

  const commitSwipe = (swipe: SwipeGesture, clientX: number, clientY: number, cancelled: boolean) => {
    if (!cancelled) {
      const deltaX = clientX - swipe.startX;
      const deltaY = clientY - swipe.startY;
      if (Math.abs(deltaX) > SWIPE_THRESHOLD && Math.abs(deltaX) > Math.abs(deltaY) * SWIPE_DIRECTION_RATIO) {
        if (deltaX < 0) {
          handleNext();
        } else {
          handlePrevious();
        }
      }
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size >= 2) {
      startPinch();
    } else if (isZoomed) {
      startPan(event.pointerId, { x: event.clientX, y: event.clientY });
    } else if (hasMultiple && !showDetails) {
      swipeRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
      swipeTargetRef.current = event.currentTarget;
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLImageElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) {
      return;
    }
    event.stopPropagation();
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2 && pinchRef.current) {
      updatePinch();
      return;
    }
    const swipe = swipeRef.current;
    if (swipe && swipe.pointerId === event.pointerId) {
      const rawDeltaX = event.clientX - swipe.startX;
      const deltaY = event.clientY - swipe.startY;
      if (!swipe.moved && Math.hypot(rawDeltaX, deltaY) > SWIPE_CLICK_SUPPRESS_DISTANCE) {
        swipe.moved = true;
      }
      applySwipeOffset(rawDeltaX);
      setIsInteracting(true);
      return;
    }
    const drag = panDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const next = { x: drag.originX + event.clientX - drag.startX, y: drag.originY + event.clientY - drag.startY };
    setPanOffset(clampPanOffset(next, zoomScale, imageRef.current, surfaceRef.current));
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLImageElement>, cancelled = false) => {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) {
      return;
    }
    event.stopPropagation();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pointers.delete(event.pointerId);
    if (pointers.size < 2) {
      pinchRef.current = null;
    }
    if (pointers.size === 1) {
      // Re-anchor the drag on the remaining finger so a pinch lift does not jump.
      const [remainingId, remaining] = [...pointers.entries()][0];
      if (isZoomed) {
        panDragRef.current = {
          pointerId: remainingId,
          startX: remaining.x,
          startY: remaining.y,
          originX: panOffset.x,
          originY: panOffset.y,
        };
      } else {
        panDragRef.current = null;
        setIsInteracting(false);
      }
      return;
    }
    if (pointers.size === 0) {
      const swipe = swipeRef.current;
      if (swipe && swipe.pointerId === event.pointerId) {
        commitSwipe(swipe, event.clientX, event.clientY, cancelled);
      }
      swipeRef.current = null;
      swipeTargetRef.current = null;
      setSwipeOffset(0);
      panDragRef.current = null;
      setIsInteracting(false);
    }
  };

  // Allow swiping anywhere on the preview stage (e.g. backdrop around an image, motion photos, or around videos).
  const handleSurfacePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    suppressBackdropClickRef.current = false;
    if (event.button !== 0 || isZoomed || !hasMultiple || showDetails || swipeRef.current || isInteractivePreviewTarget(event.target)) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    swipeRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
    swipeTargetRef.current = event.currentTarget;
  };

  const handleSurfacePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId || swipeTargetRef.current !== event.currentTarget) {
      return;
    }
    const rawDeltaX = event.clientX - swipe.startX;
    const deltaY = event.clientY - swipe.startY;
    if (!swipe.moved && Math.hypot(rawDeltaX, deltaY) > SWIPE_CLICK_SUPPRESS_DISTANCE) {
      swipe.moved = true;
    }
    if (swipe.moved) {
      applySwipeOffset(rawDeltaX);
      setIsInteracting(true);
    }
  };

  const handleSurfacePointerEnd = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const swipe = swipeRef.current;
    if (!swipe || swipe.pointerId !== event.pointerId || swipeTargetRef.current !== event.currentTarget) {
      return;
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (swipe.moved) {
      suppressBackdropClickRef.current = true;
    }
    commitSwipe(swipe, event.clientX, event.clientY, cancelled);
    swipeRef.current = null;
    swipeTargetRef.current = null;
    setSwipeOffset(0);
    setIsInteracting(false);
  };

  if (!itemCount || !currentItem) {
    return null;
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (!nextOpen && showDetails && eventDetails.reason === "escape-key") {
          eventDetails.cancel();
          setShowDetails(false);
          return;
        }
        if (!nextOpen) {
          releaseBackGuard();
        }
        onOpenChange(nextOpen);
      }}
    >
      <Dialog.Popup variant="bare" fullScreen onKeyDown={handleKeyDown}>
        <div className="absolute inset-0 bg-black/92">
          <div className="mu-visually-hidden">
            <Dialog.Title>{currentItem.filename || t("attachment-preview.title")}</Dialog.Title>
            <Dialog.Description>{t("attachment-preview.description")}</Dialog.Description>
          </div>

          <div
            className={cn(
              "absolute inset-x-0 top-0 z-50 bg-linear-to-b from-black/70 via-black/35 to-transparent px-3 pb-6 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5 sm:pt-4",
              showDetails && "lg:pr-[23rem]",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 text-mu-text" data-theme="dark">
                <div className="truncate mu-label">{currentItem.filename || t("attachment-preview.title")}</div>
                {hasMultiple && (
                  <div className="mt-1 mu-caption text-mu-text-secondary">
                    {safeIndex + 1} / {itemCount}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5" data-theme="dark">
                {annotationSource && (
                  <Button icon={<PaletteIcon />} onClick={() => setAnnotation(annotationSource)}>
                    {t("editor.drawing.annotate")}
                  </Button>
                )}
                <Button
                  onClick={() => setShowDetails((visible) => !visible)}
                  aria-label={showDetails ? t("attachment-details.actions.hide") : t("attachment-details.actions.show")}
                  aria-expanded={showDetails}
                  aria-controls="attachment-media-details"
                  icon={<InfoIcon />}
                />
                <Button onClick={handleClose} aria-label={t("attachment-preview.close")} icon={<X />} />
              </div>
            </div>
          </div>

          <div
            ref={surfaceRef}
            data-testid={isImagePreview ? "preview-zoom-surface" : "preview-stage-surface"}
            className={cn(
              "flex h-full w-full items-center justify-center px-3 pb-20 pt-16 sm:px-16 sm:pb-8 sm:pt-20",
              isImagePreview && !isZoomed && "cursor-zoom-in",
              showDetails && "lg:pr-[26rem]",
            )}
            style={{ touchAction: hasMultiple && !showDetails ? "none" : undefined }}
            onWheel={handleWheel}
            onPointerDown={handleSurfacePointerDown}
            onPointerMove={handleSurfacePointerMove}
            onPointerUp={handleSurfacePointerEnd}
            onPointerCancel={(event) => handleSurfacePointerEnd(event, true)}
            onClick={(event) => {
              if (suppressBackdropClickRef.current) {
                suppressBackdropClickRef.current = false;
                return;
              }
              if (event.target === event.currentTarget && !isZoomed) {
                if (showDetails) {
                  setShowDetails(false);
                } else {
                  handleClose();
                }
              }
            }}
          >
            <div
              className="flex max-h-full max-w-full items-center justify-center"
              style={
                !isImagePreview && swipeOffset !== 0
                  ? {
                      transform: `translate3d(${swipeOffset}px, 0, 0)`,
                      transition: isInteracting ? "none" : "transform 120ms ease-out",
                    }
                  : undefined
              }
              onClick={(event) => event.stopPropagation()}
            >
              {currentItem.kind === "video" ? (
                <video
                  key={currentItem.id}
                  src={currentItem.sourceUrl}
                  poster={currentItem.posterUrl}
                  className={cn(
                    "max-h-[calc(100dvh-8rem)] max-w-[calc(100vw-1.5rem)] rounded-mu-md object-contain sm:max-h-[calc(100dvh-7rem)] sm:max-w-[calc(100vw-8rem)]",
                    showDetails && "lg:max-w-[calc(100vw-30rem)]",
                  )}
                  controls
                  autoPlay
                  playsInline
                />
              ) : currentItem.kind === "motion" ? (
                <MotionPhotoPreview
                  key={currentItem.id}
                  posterUrl={currentItem.posterUrl}
                  motionUrl={currentItem.motionUrl}
                  alt={t("attachment-preview.live-photo-alt", { index: safeIndex + 1, count: itemCount })}
                  presentationTimestampUs={currentItem.presentationTimestampUs}
                  badgeClassName="left-3 top-3 sm:left-4 sm:top-4"
                  mediaClassName={cn(
                    "max-h-[calc(100dvh-8rem)] max-w-[calc(100vw-1.5rem)] rounded-mu-md object-contain sm:max-h-[calc(100dvh-7rem)] sm:max-w-[calc(100vw-8rem)]",
                    showDetails && "lg:max-w-[calc(100vw-30rem)]",
                  )}
                />
              ) : (
                <img
                  ref={imageRef}
                  src={currentItem.sourceUrl}
                  alt={t("attachment-preview.image-alt", { index: safeIndex + 1, count: itemCount })}
                  className={cn(
                    "max-h-[calc(100dvh-8rem)] max-w-[calc(100vw-1.5rem)] rounded-mu-md object-contain select-none sm:max-h-[calc(100dvh-7rem)] sm:max-w-[calc(100vw-8rem)]",
                    showDetails && "lg:max-w-[calc(100vw-30rem)]",
                    (isZoomed || hasMultiple) && (isInteracting ? "cursor-grabbing" : "cursor-grab"),
                  )}
                  style={{
                    transform: `translate3d(${panOffset.x + swipeOffset}px, ${panOffset.y}px, 0) scale(${zoomScale})`,
                    transition: isInteracting ? "none" : "transform 120ms ease-out",
                    transformOrigin: "center center",
                    touchAction: "none",
                  }}
                  onDoubleClick={handleDoubleClick}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerEnd}
                  onPointerCancel={(event) => handlePointerEnd(event, true)}
                  draggable={false}
                  loading="eager"
                  decoding="async"
                />
              )}
            </div>
          </div>

          {showPhotoBottomBar && (
            <div
              className={cn(
                "absolute inset-x-0 bottom-0 z-30 px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-4 sm:px-3 sm:pb-3 sm:pt-6",
                showDetails && "hidden lg:block lg:pr-[22rem]",
              )}
            >
              {/* The bar keeps its glass so the counter and zoom readout stay legible over the photo. */}
              <div
                data-theme="dark"
                className="mx-auto flex w-fit max-w-full items-center gap-0.5 rounded-full bg-black/60 px-1.5 py-1.5 backdrop-blur-sm sm:gap-1 sm:px-2 sm:py-2"
              >
                {hasMultiple && !sm && (
                  <>
                    <Button
                      aria-label={t("attachment-preview.previous")}
                      onClick={handlePrevious}
                      disabled={!canGoPrevious}
                      icon={<ChevronLeft />}
                    />
                    <div className="min-w-7 px-0.5 text-center mu-label-sm tabular-nums text-mu-text-secondary">
                      {safeIndex + 1}/{itemCount}
                    </div>
                    <Button aria-label={t("attachment-preview.next")} onClick={handleNext} disabled={!canGoNext} icon={<ChevronRight />} />
                    <div className="mx-0.5 h-5 w-px bg-mu-line sm:mx-1" />
                  </>
                )}
                {isImagePreview && (
                  <>
                    <Button aria-label={t("map.zoom-out")} onClick={handleZoomOut} disabled={zoomScale === MIN_ZOOM} icon={<ZoomOut />} />
                    <div className="min-w-10 px-1 text-center mu-label-sm tabular-nums text-mu-text-secondary sm:min-w-12 sm:px-2">
                      {zoomPercent}%
                    </div>
                    <Button aria-label={t("map.zoom-in")} onClick={handleZoomIn} disabled={zoomScale === MAX_ZOOM} icon={<ZoomIn />} />
                    <Button aria-label={t("attachment-preview.reset-zoom")} onClick={resetZoom} disabled={!isZoomed} icon={<RotateCcw />} />
                  </>
                )}
                {downloadTarget && (
                  <>
                    {isImagePreview && <div className="mx-0.5 h-5 w-px bg-mu-line sm:mx-1" />}
                    <Button
                      aria-label={downloadAriaLabel}
                      title={t("common.download")}
                      onClick={() => void handleDownload()}
                      loading={isDownloading}
                      loadingLabel={downloadAriaLabel}
                      icon={<Download />}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {hasMultiple && sm && (
            <>
              <NavButton
                side="left"
                disabled={!canGoPrevious}
                label={t("attachment-preview.previous")}
                onClick={handlePrevious}
                icon={<ChevronLeft />}
              />
              <NavButton
                side="right"
                disabled={!canGoNext}
                label={t("attachment-preview.next")}
                onClick={handleNext}
                icon={<ChevronRight />}
                detailsOpen={showDetails}
              />
            </>
          )}

          {hasMultiple && !sm && !showPhotoBottomBar && !showDetails && (
            <div className="absolute inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6">
              <div
                data-theme="dark"
                className="mx-auto flex max-w-xs items-center justify-between rounded-full bg-black/55 px-2 py-2 backdrop-blur-sm"
              >
                <Button size="sm" icon={<ChevronLeft />} onClick={handlePrevious} disabled={!canGoPrevious}>
                  {t("common.previous")}
                </Button>
                <div className="px-3 mu-caption tabular-nums text-mu-text-secondary">
                  {safeIndex + 1} / {itemCount}
                </div>
                <Button size="sm" iconEnd={<ChevronRight />} onClick={handleNext} disabled={!canGoNext}>
                  {t("common.next")}
                </Button>
              </div>
            </div>
          )}

          {showDetails && <MediaMetadataDetails id="attachment-media-details" item={currentItem} onClose={() => setShowDetails(false)} />}
        </div>
      </Dialog.Popup>
      {open && annotation && drawingContext && (
        <Suspense fallback={null}>
          <DrawingViewer
            key={annotation.name}
            attachment={annotation}
            memo={drawingContext.memo}
            canEdit={drawingContext.canEdit}
            annotate
            onClose={() => setAnnotation(undefined)}
            onNoScene={() => setAnnotation(undefined)}
          />
        </Suspense>
      )}
    </Dialog.Root>
  );
}

interface NavButtonProps {
  side: "left" | "right";
  disabled: boolean;
  label: string;
  onClick: () => void;
  icon: React.ReactElement;
  detailsOpen?: boolean;
}

/** Previous and next at the screen's sides; the wrapper places the key and makes it a dark key over the photo. */
const NavButton = ({ side, disabled, label, onClick, icon, detailsOpen = false }: NavButtonProps) => (
  <div
    data-theme="dark"
    className={cn(
      "absolute top-1/2 z-20 -translate-y-1/2",
      side === "left" ? "left-4" : detailsOpen ? "right-4 lg:right-[23rem]" : "right-4",
    )}
  >
    <Button aria-label={label} onClick={onClick} disabled={disabled} icon={icon} />
  </div>
);

export default PreviewImageDialog;
