import { create } from "@bufbuild/protobuf";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MemoBody from "@/components/MemoView/components/MemoBody";
import { useMemoHandlers } from "@/components/MemoView/hooks/useMemoHandlers";
import { AttachmentSchema } from "@/types/proto/api/attachment_service_pb";
import type { PreviewMediaItem } from "@/utils/media-item";

const mockState = vi.hoisted(() => ({
  memo: {
    name: "memos/1",
    content: "",
    relations: [] as unknown[],
    attachments: [] as ReturnType<typeof create<typeof AttachmentSchema>>[],
    reactions: [] as unknown[],
  },
  openPreview: vi.fn(),
  inlineMarkup: "",
}));

vi.mock("@/utils/i18n", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/i18n")>()),
  useTranslate: () => (key: string) => key,
}));

vi.mock("@/hooks/useDevicePreferences", () => ({
  useDevicePreferences: () => ({ doubleClickEdit: false }),
}));

vi.mock("@/hooks/useCurrentUser", () => ({ default: () => undefined }));

vi.mock("@/components/MemoReactionListView", () => ({
  MemoReactionListView: () => null,
}));

vi.mock("@/components/MemoEditor/MemoEditor", () => ({
  MemoEditor: ({ onClick }: { onClick?: (e: React.MouseEvent) => void }) => (
    <div data-memo-content onMouseUp={onClick} dangerouslySetInnerHTML={{ __html: mockState.inlineMarkup }} />
  ),
}));

vi.mock("@/components/MemoView/MemoViewContext", () => ({
  useMemoViewContext: () => ({
    memo: mockState.memo,
    creator: undefined,
    currentUser: undefined,
    parentPage: "/",
    cardWidth: 0,
    isArchived: false,
    readonly: true,
    pending: undefined,
    showBlurredContent: true,
    blurred: false,
    isEditing: false,
    openEditor: vi.fn(),
    closeEditor: vi.fn(),
    onEditorFocusModeChange: vi.fn(),
    toggleBlurVisibility: vi.fn(),
    openPreview: mockState.openPreview,
  }),
}));

const imageAttachment = (uid: string, filename: string) =>
  create(AttachmentSchema, {
    name: `attachments/${uid}`,
    filename,
    type: "image/png",
  });

const InlineHarness = ({
  attachments = [],
  galleryPreviewItems = [],
  onPreview,
}: {
  attachments?: ReturnType<typeof imageAttachment>[];
  galleryPreviewItems?: PreviewMediaItem[];
  onPreview: (items: string | string[] | PreviewMediaItem[], index?: number) => void;
}) => {
  const { handleMemoContentClick } = useMemoHandlers({
    readonly: true,
    openEditor: vi.fn(),
    openPreview: onPreview,
    attachments,
    galleryPreviewItems,
  });

  return (
    <div data-memo-content onMouseUp={handleMemoContentClick}>
      <img src="/file/attachments/inline-1/first.png" alt="first" />
      <a href="https://example.com">
        <img src="https://example.com/linked-badge.png" alt="badge" />
      </a>
      <img src="https://example.com/second.png" alt="second photo" />
    </div>
  );
};

describe("inline memo image preview collection", () => {
  it("opens all inline images plus gallery items at the clicked index and excludes linked images", () => {
    const onPreview = vi.fn();
    const inlineAtt = imageAttachment("inline-1", "first.png");
    const galleryItem: PreviewMediaItem = {
      id: "attachments/gallery-1",
      kind: "image",
      sourceUrl: "/file/attachments/gallery-1/third.png",
      posterUrl: "/file/attachments/gallery-1/third.png?thumbnail=true",
      filename: "third.png",
    };

    render(<InlineHarness attachments={[inlineAtt]} galleryPreviewItems={[galleryItem]} onPreview={onPreview} />);

    // Clicking an image inside a link must not trigger preview.
    fireEvent.mouseUp(screen.getByAltText("badge"), { button: 0 });
    expect(onPreview).not.toHaveBeenCalled();

    // Clicking the second previewable inline image opens all 3 items at index 1.
    fireEvent.mouseUp(screen.getByAltText("second photo"), { button: 0 });
    expect(onPreview).toHaveBeenCalledTimes(1);
    const [items, index] = onPreview.mock.calls[0] as [PreviewMediaItem[], number];
    expect(index).toBe(1);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      id: "attachments/inline-1",
      filename: "first.png",
      attachments: [inlineAtt],
    });
    expect(items[1]).toMatchObject({
      id: "https://example.com/second.png",
      sourceUrl: "https://example.com/second.png",
      filename: "second photo",
    });
    expect(items[2]).toEqual(galleryItem);
  });

  it("combines inline images and gallery attachments when opening from MemoBody gallery or inline content", () => {
    mockState.openPreview.mockReset();
    const inlineAtt = imageAttachment("inline-a", "inline-a.png");
    const galleryAtt = imageAttachment("gallery-b", "gallery-b.png");
    mockState.memo = {
      name: "memos/1",
      content: "![inline-a](/file/attachments/inline-a)",
      relations: [],
      attachments: [inlineAtt, galleryAtt],
      reactions: [],
    };
    mockState.inlineMarkup = '<img src="/file/attachments/inline-a/inline-a.png" alt="inline-a" />';

    render(<MemoBody />);

    // Opening from the gallery includes the inline image ahead of it at index 1.
    fireEvent.click(screen.getByRole("button", { name: "gallery-b.png" }));
    expect(mockState.openPreview).toHaveBeenLastCalledWith(
      [
        expect.objectContaining({ id: "attachments/inline-a", filename: "inline-a.png" }),
        expect.objectContaining({ id: "attachments/gallery-b", filename: "gallery-b.png" }),
      ],
      1,
    );

    // Opening from the inline image includes the gallery attachment after it at index 0.
    fireEvent.mouseUp(screen.getByAltText("inline-a"), { button: 0 });
    expect(mockState.openPreview).toHaveBeenLastCalledWith(
      [
        expect.objectContaining({ id: "attachments/inline-a", filename: "inline-a.png" }),
        expect.objectContaining({ id: "attachments/gallery-b", filename: "gallery-b.png" }),
      ],
      0,
    );
  });
});
