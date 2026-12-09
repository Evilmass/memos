import { create } from "@bufbuild/protobuf";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PreviewImageDialog from "@/components/PreviewImageDialog";
import { toast } from "@/lib/toast";
import {
  AttachmentSchema,
  MediaCaptureTimeSchema,
  MediaLocationSchema,
  MediaMetadataSchema,
  MotionMediaFamily,
  MotionMediaRole,
  MotionMediaSchema,
  PhotoMetadataSchema,
} from "@/types/proto/api/attachment_service_pb";
import english from "../src/locales/en.json";

vi.mock("@/hooks/useMediaQuery", () => ({
  __esModule: true,
  default: () => false,
}));

vi.mock("@/components/map/LazyLocationPicker", () => ({
  LazyLocationPicker: () => <div data-testid="attachment-location-map" />,
}));

// Render the English copy, so the assertions read like the screen.
vi.mock("@/utils/i18n", () => ({
  findNearestMatchedLanguage: (language: string) => language || "en",
  useTranslate: () => (key: string, params?: Record<string, unknown>) => {
    const text = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], english);
    return typeof text === "string" ? text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(params?.[name])) : key;
  },
}));

const buildAttachmentWithPhotoMetadata = () =>
  create(AttachmentSchema, {
    name: "attachments/photo-1",
    filename: "photo.jpg",
    type: "image/jpeg",
    size: 4_200_000n,
    mediaMetadata: create(MediaMetadataSchema, {
      width: 4032,
      height: 3024,
      details: {
        case: "photo",
        value: create(PhotoMetadataSchema, {
          captureTime: create(MediaCaptureTimeSchema, { localDateTime: "2026-08-10T14:32:18" }),
          location: create(MediaLocationSchema, { latitude: 1.3521, longitude: 103.8198, altitudeMeters: 18.4 }),
          sourceExifOrientation: 6,
          cameraMake: "Apple",
          cameraModel: "iPhone",
          lensModel: "Main Camera",
          fNumber: 1.78,
          exposureTimeSeconds: 1 / 120,
          iso: 64,
          focalLengthMm: 6.86,
        }),
      },
    }),
  });

// jsdom has no layout engine, so pan bounds need explicit image and surface sizes.
const mockPreviewLayout = (image: { width: number; height: number }, surface: { width: number; height: number }) => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(image.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(image.height);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(surface.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(surface.height);
};

// The pinch anchor is measured from the image's layout center, which the untransformed wrapper reports.
const mockImageCenter = (image: HTMLElement, x: number, y: number) => {
  const wrapper = image.parentElement as HTMLElement;
  vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue({
    x: x - 200,
    y: y - 150,
    left: x - 200,
    top: y - 150,
    right: x + 200,
    bottom: y + 150,
    width: 400,
    height: 300,
    toJSON: () => ({}),
  } as DOMRect);
};

describe("Markup entry", () => {
  it.each([
    { canEdit: true, external: false, visible: true },
    { canEdit: false, external: false, visible: false },
    { canEdit: true, external: true, visible: false },
  ])("limits annotation to editable instance images: $canEdit/$external", ({ canEdit, external, visible }) => {
    const attachment = create(AttachmentSchema, {
      name: "attachments/source",
      filename: "source.png",
      type: "image/png",
      externalLink: external ? "https://example.com/photo.png" : "",
    });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: attachment.name, kind: "image", sourceUrl: "/source.png", filename: attachment.filename }]}
        drawingContext={{ memo: { name: "memos/a", attachments: [attachment] }, canEdit }}
      />,
    );
    const action = screen.queryByRole("button", { name: "Markup" });
    if (visible) {
      expect(action).toHaveTextContent("Markup");
      expect(action?.querySelector("svg")).toHaveClass("lucide-palette");
    } else expect(action).not.toBeInTheDocument();
  });
});

describe("<PreviewImageDialog>", () => {
  beforeEach(() => {
    // jsdom ships PointerEvent but not pointer capture: stub the capture methods.
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => true);
    Element.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    // Prototype assignments outlive `restoreMocks`, so drop them explicitly.
    for (const method of ["setPointerCapture", "hasPointerCapture", "releasePointerCapture"]) {
      Reflect.deleteProperty(Element.prototype, method);
    }
  });
  it("provides a dialog description without accessibility warnings", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    await waitFor(() => {
      expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining("Missing `Description`"));
    });
  });

  it("keeps hook order stable when preview items appear after an empty render", () => {
    const { rerender } = render(<PreviewImageDialog open onOpenChange={vi.fn()} items={[]} />);

    expect(() => {
      rerender(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
        />,
      );
    }).not.toThrow();

    expect(screen.getByAltText("Preview image 1 of 1")).toBeInTheDocument();
  });

  it("shows zoom controls for image previews", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    expect(screen.getByRole("button", { name: /zoom in/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /zoom out/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /reset zoom/i })).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("toggles image zoom on double click", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");

    fireEvent.doubleClick(image);

    expect(image).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(2)" });
    expect(screen.getByText("200%")).toBeInTheDocument();
  });

  it("pans a zoomed image with a pointer drag", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 100, clientY: 120 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 180, clientY: 160 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 180, clientY: 160 });

    expect(image).toHaveStyle({ transform: "translate3d(80px, 40px, 0) scale(2)" });
  });

  it("clamps the pan to the enlarged image bounds", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 100000, clientY: 100000 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 100000, clientY: 100000 });

    expect(image).toHaveStyle({ transform: "translate3d(900px, 500px, 0) scale(2)" });
  });

  it("clamps the pan to the padded content area", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const surface = screen.getByTestId("preview-zoom-surface");
    surface.style.paddingBottom = "80px";
    surface.style.paddingLeft = "64px";
    surface.style.paddingRight = "416px";
    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 100000, clientY: 100000 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 100000, clientY: 100000 });

    expect(image).toHaveStyle({ transform: "translate3d(1140px, 540px, 0) scale(2)" });
  });

  it("does not pan an image that sits at fit zoom", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 200, clientY: 200 });

    expect(image).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("drops the pan when the zoom returns to fit", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 100, clientY: 120 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 180, clientY: 160 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 180, clientY: 160 });

    fireEvent.click(screen.getByRole("button", { name: /reset zoom/i }));

    expect(image).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("resets the pan when switching to another item", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const firstImage = screen.getByAltText("Preview image 1 of 2");
    fireEvent.doubleClick(firstImage);
    fireEvent.pointerDown(firstImage, { button: 0, pointerId: 1, clientX: 100, clientY: 120 });
    fireEvent.pointerMove(firstImage, { pointerId: 1, clientX: 180, clientY: 160 });

    fireEvent.click(screen.getByRole("button", { name: /next item/i }));

    expect(screen.getByAltText("Preview image 2 of 2")).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("clears a stale drag when the item changes", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "video-1", kind: "video", sourceUrl: "/video.mp4", posterUrl: "/poster.jpg", filename: "video.mp4" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 200, clientY: 300 });
    expect(image).toHaveStyle({ transform: "translate3d(-100px, 0px, 0) scale(2)" });

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "ArrowLeft" });

    const returned = screen.getByAltText("Preview image 1 of 2");
    fireEvent.doubleClick(returned);
    fireEvent.pointerMove(returned, { pointerId: 1, clientX: 220, clientY: 300 });

    expect(returned).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(2)" });
  });

  it("zooms about the gesture midpoint with a two-finger pinch", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    mockImageCenter(image, 300, 300);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(image, { button: 0, pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 2, clientX: 450, clientY: 300 });

    expect(image).toHaveStyle({ transform: "translate3d(-50px, 0px, 0) scale(2)" });
    expect(screen.getByText("200%")).toBeInTheDocument();
  });

  it("keeps a pinch around the image center from drifting", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    mockImageCenter(image, 300, 300);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerDown(image, { button: 0, pointerId: 2, clientX: 350, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 200, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 2, clientX: 400, clientY: 300 });

    expect(image).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(2)" });
  });

  it("clamps a pinch at fit zoom and drops the pan", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 100, clientY: 120 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 180, clientY: 160 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 180, clientY: 160 });
    expect(image).toHaveStyle({ transform: "translate3d(80px, 40px, 0) scale(2)" });

    fireEvent.pointerDown(image, { button: 0, pointerId: 2, clientX: 100, clientY: 100 });
    fireEvent.pointerDown(image, { button: 0, pointerId: 3, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 2, clientX: 190, clientY: 190 });
    fireEvent.pointerMove(image, { pointerId: 3, clientX: 210, clientY: 210 });

    expect(image).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("keeps panning with the finger that stays after a pinch", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 1");
    mockImageCenter(image, 300, 300);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerDown(image, { button: 0, pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 2, clientX: 450, clientY: 300 });
    expect(image).toHaveStyle({ transform: "translate3d(-50px, 0px, 0) scale(2)" });

    fireEvent.pointerUp(image, { pointerId: 2, clientX: 450, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 270, clientY: 300 });

    expect(image).toHaveStyle({ transform: "translate3d(-30px, 0px, 0) scale(2)" });
  });

  it("follows the finger and swipes to the next image in a gallery", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 150, clientY: 300 });
    expect(image).toHaveStyle({ transform: "translate3d(-100px, 0px, 0) scale(1)" });

    fireEvent.pointerUp(image, { pointerId: 1, clientX: 150, clientY: 300 });
    expect(screen.getByAltText("Preview image 2 of 2")).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("swipes back to the previous image", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        initialIndex={1}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 2 of 2");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 150, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 250, clientY: 300 });

    expect(screen.getByAltText("Preview image 1 of 2")).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("ignores short and vertical drags in a gallery", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 220, clientY: 300 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 220, clientY: 300 });
    expect(screen.getByAltText("Preview image 1 of 2")).toBeInTheDocument();

    fireEvent.pointerDown(image, { button: 0, pointerId: 2, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 2, clientX: 150, clientY: 400 });
    fireEvent.pointerUp(image, { pointerId: 2, clientX: 150, clientY: 400 });
    expect(screen.getByAltText("Preview image 1 of 2")).toBeInTheDocument();
  });

  it("ignores a cancelled swipe", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 150, clientY: 300 });
    fireEvent.pointerCancel(image, { pointerId: 1, clientX: 150, clientY: 300 });

    expect(screen.getByAltText("Preview image 1 of 2")).toHaveStyle({ transform: "translate3d(0px, 0px, 0) scale(1)" });
  });

  it("pans a zoomed gallery instead of swiping", () => {
    mockPreviewLayout({ width: 1200, height: 800 }, { width: 600, height: 600 });
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.doubleClick(image);
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 250, clientY: 300 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 150, clientY: 300 });
    fireEvent.pointerUp(image, { pointerId: 1, clientX: 150, clientY: 300 });

    expect(screen.getByAltText("Preview image 1 of 2")).toHaveStyle({ transform: "translate3d(-100px, 0px, 0) scale(2)" });
  });

  it("zooms image previews with the wheel", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", posterUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    fireEvent.wheel(screen.getByTestId("preview-zoom-surface"), { deltaY: -100 });

    expect(screen.getByText("120%")).toBeInTheDocument();
  });

  it("does not show zoom controls for video previews", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "video-1", kind: "video", sourceUrl: "/video.mp4", posterUrl: "/poster.jpg", filename: "video.mp4" }]}
      />,
    );

    expect(screen.queryByRole("button", { name: /zoom in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /zoom out/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reset zoom/i })).not.toBeInTheDocument();
  });

  it("keeps previous and next controls available for mobile image galleries", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /previous item/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next item/i })).toBeInTheDocument();
  });

  it("switches items with the arrow keys while focus is inside the dialog", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    // The dialog traps focus, so key presses start from a control inside it and bubble through the popup.
    const closeButton = screen.getByRole("button", { name: /close preview/i });
    fireEvent.keyDown(closeButton, { key: "ArrowRight" });
    expect(screen.getByAltText("Preview image 2 of 2")).toBeInTheDocument();

    fireEvent.keyDown(closeButton, { key: "ArrowRight" });
    expect(screen.getByAltText("Preview image 2 of 2")).toBeInTheDocument();

    fireEvent.keyDown(closeButton, { key: "ArrowLeft" });
    expect(screen.getByAltText("Preview image 1 of 2")).toBeInTheDocument();
  });

  it("shows saved media details on demand with grouped, lean facts", () => {
    const attachment = buildAttachmentWithPhotoMetadata();
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          {
            id: attachment.name,
            kind: "image",
            sourceUrl: "/image.jpg",
            posterUrl: "/image.jpg",
            filename: attachment.filename,
            attachments: [attachment],
          },
        ]}
      />,
    );

    expect(screen.queryByText("4032 × 3024 px")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show attachment details" }));

    expect(screen.getByText("4032 × 3024 px")).toBeInTheDocument();
    expect(screen.getByText("Apple iPhone")).toBeInTheDocument();
    expect(screen.getByText("ƒ/1.78 · 1/120 s · ISO 64 · 6.86 mm")).toBeInTheDocument();
    expect(screen.getByText("1.35210°, 103.81980°")).toBeInTheDocument();
    expect(screen.getByText("Time zone unknown")).toBeInTheDocument();
  });

  it("loads the attachment map only after an explicit action", () => {
    const attachment = buildAttachmentWithPhotoMetadata();
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          {
            id: attachment.name,
            kind: "image",
            sourceUrl: "/image.jpg",
            filename: attachment.filename,
            attachments: [attachment],
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show attachment details" }));
    expect(screen.queryByTestId("attachment-location-map")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show map" }));
    expect(screen.getByTestId("attachment-location-map")).toBeInTheDocument();
  });

  it("closes details before closing the media dialog with Escape", async () => {
    const onOpenChange = vi.fn();
    render(
      <PreviewImageDialog
        open
        onOpenChange={onOpenChange}
        items={[{ id: "image-1", kind: "image", sourceUrl: "/image.jpg", filename: "image.jpg" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show attachment details" }));
    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(screen.queryByLabelText("Details")).not.toBeInTheDocument());
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("swipes across items from the surrounding stage without triggering backdrop close", () => {
    const onOpenChange = vi.fn();
    render(
      <PreviewImageDialog
        open
        onOpenChange={onOpenChange}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const surface = screen.getByTestId("preview-zoom-surface");
    fireEvent.pointerDown(surface, { button: 0, pointerId: 1, clientX: 280, clientY: 60 });
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: 160, clientY: 60 });
    fireEvent.pointerUp(surface, { pointerId: 1, clientX: 160, clientY: 60 });
    fireEvent.click(surface);

    expect(screen.getByAltText("Preview image 2 of 2")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("applies edge resistance when swiping past the first item", () => {
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const image = screen.getByAltText("Preview image 1 of 2");
    fireEvent.pointerDown(image, { button: 0, pointerId: 1, clientX: 100, clientY: 200 });
    fireEvent.pointerMove(image, { pointerId: 1, clientX: 200, clientY: 200 });

    expect(image).toHaveStyle({ transform: "translate3d(25px, 0px, 0) scale(1)" });
  });

  it("swipes from a motion photo or video stage to the next item", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          { id: "motion-1", kind: "motion", posterUrl: "/live.jpg", motionUrl: "/live.mp4", filename: "live.jpg" },
          { id: "image-2", kind: "image", sourceUrl: "/image-2.jpg", posterUrl: "/image-2.jpg", filename: "image-2.jpg" },
        ]}
      />,
    );

    const stage = screen.getByTestId("preview-stage-surface");
    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 260, clientY: 200 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 140, clientY: 200 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 140, clientY: 200 });

    expect(screen.getByAltText("Preview image 2 of 2")).toBeInTheDocument();
  });

  it("closes the preview on browser back instead of navigating back to the home route", async () => {
    window.history.replaceState(null, "", "/");
    const MemoRoutePage = () => {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <div>Memo detail page</div>
          <button type="button" onClick={() => setOpen(true)}>
            Open image
          </button>
          <PreviewImageDialog
            open={open}
            onOpenChange={setOpen}
            items={[{ id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" }]}
          />
        </div>
      );
    };

    const router = createBrowserRouter([
      { path: "/", element: <div>Home page</div> },
      { path: "/memos/1", element: <MemoRoutePage /> },
    ]);

    render(<RouterProvider router={router} />);
    expect(await screen.findByText("Home page")).toBeInTheDocument();

    await act(async () => {
      await router.navigate("/memos/1");
    });
    expect(await screen.findByText("Memo detail page")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open image" }));
    expect(screen.getByAltText("Preview image 1 of 1")).toBeInTheDocument();

    // First back closes the preview and keeps the memo detail route active.
    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(screen.queryByAltText("Preview image 1 of 1")).not.toBeInTheDocument());
    expect(screen.getByText("Memo detail page")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/memos/1");

    // Second back navigates to Home normally.
    act(() => {
      window.history.back();
    });
    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("cleans up the history guard when closed via the close button so one back navigates away", async () => {
    window.history.replaceState(null, "", "/");
    const MemoRoutePage = () => {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <div>Memo detail page</div>
          <button type="button" onClick={() => setOpen(true)}>
            Open image
          </button>
          <PreviewImageDialog
            open={open}
            onOpenChange={setOpen}
            items={[{ id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" }]}
          />
        </div>
      );
    };

    const router = createBrowserRouter([
      { path: "/", element: <div>Home page</div> },
      { path: "/memos/1", element: <MemoRoutePage /> },
    ]);

    render(<RouterProvider router={router} />);
    await screen.findByText("Home page");

    await act(async () => {
      await router.navigate("/memos/1");
    });
    await screen.findByText("Memo detail page");

    fireEvent.click(screen.getByRole("button", { name: "Open image" }));
    expect(screen.getByAltText("Preview image 1 of 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /close preview/i }));
    await waitFor(() => expect(screen.queryByAltText("Preview image 1 of 1")).not.toBeInTheDocument());
    // Wait for the async history.back() cleanup to settle before pressing Back.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByText("Memo detail page")).toBeInTheDocument();

    act(() => {
      window.history.back();
    });
    expect(await screen.findByText("Home page")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("keeps back dismissal working when reopening immediately after closing via UI", async () => {
    window.history.replaceState(null, "", "/");
    const MemoRoutePage = () => {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <div>Memo detail page</div>
          <button type="button" onClick={() => setOpen(true)}>
            Open image
          </button>
          <PreviewImageDialog
            open={open}
            onOpenChange={setOpen}
            items={[{ id: "image-1", kind: "image", sourceUrl: "/image-1.jpg", posterUrl: "/image-1.jpg", filename: "image-1.jpg" }]}
          />
        </div>
      );
    };

    const router = createBrowserRouter([
      { path: "/", element: <div>Home page</div> },
      { path: "/memos/1", element: <MemoRoutePage /> },
    ]);

    render(<RouterProvider router={router} />);
    await screen.findByText("Home page");
    await act(async () => {
      await router.navigate("/memos/1");
    });
    await screen.findByText("Memo detail page");

    fireEvent.click(screen.getByRole("button", { name: "Open image" }));
    fireEvent.click(screen.getByRole("button", { name: /close preview/i }));
    fireEvent.click(screen.getByRole("button", { name: "Open image" }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByAltText("Preview image 1 of 1")).toBeInTheDocument();

    act(() => {
      window.history.back();
    });
    await waitFor(() => expect(screen.queryByAltText("Preview image 1 of 1")).not.toBeInTheDocument());
    expect(screen.getByText("Memo detail page")).toBeInTheDocument();
  });

  it("downloads a same-origin image directly on desktop even when Web Share exists", () => {
    const clickedAnchors: Array<{ href: string; download: string; isConnected: boolean }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download, isConnected: this.isConnected });
    });
    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn(() => true);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    try {
      render(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[{ id: "image-1", kind: "image", sourceUrl: "/file/attachments/1/photo.jpg", filename: "photo.jpg" }]}
        />,
      );

      const downloadButton = screen.getByRole("button", { name: "Download photo.jpg" });
      expect(downloadButton).toHaveAttribute("title", "Download");

      fireEvent.click(downloadButton);

      expect(clickedAnchors).toEqual([{ href: "/file/attachments/1/photo.jpg", download: "photo.jpg", isConnected: true }]);
      expect(shareSpy).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("prepares the image file on touch devices and calls navigator.share synchronously with only files", async () => {
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as typeof window.matchMedia;

    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn(() => true);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(new Blob(["jpeg-bytes"]), { status: 200, headers: { "Content-Type": "image/jpeg" } }));

    try {
      render(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[{ id: "image-1", kind: "image", sourceUrl: "/file/attachments/1/photo.jpg", filename: "photo.jpg" }]}
        />,
      );

      await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      // Allow the prefetch response.blob() microtask to finish before tapping.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      fireEvent.click(screen.getByRole("button", { name: "Download photo.jpg" }));

      // Synchronous call right on click preserves iOS Safari's user gesture without any preceding await.
      expect(shareSpy).toHaveBeenCalledTimes(1);
      const [payload] = shareSpy.mock.calls[0] as [ShareData];
      expect(Object.keys(payload)).toEqual(["files"]);
      expect(payload.files).toHaveLength(1);
      expect(payload.files?.[0]).toBeInstanceOf(File);
      expect(payload.files?.[0]?.name).toBe("photo.jpg");
      expect(payload.files?.[0]?.type).toBe("image/jpeg");
      expect(clickedAnchors).toEqual([]);
    } finally {
      window.matchMedia = originalMatchMedia;
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("does not fall back to browser download when the user cancels the native share sheet", async () => {
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    const toastSpy = vi.spyOn(toast, "add").mockImplementation(() => "");
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as typeof window.matchMedia;

    const shareSpy = vi.fn().mockRejectedValue(new DOMException("Share canceled", "AbortError"));
    const canShareSpy = vi.fn(() => true);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Blob(["png-bytes"]), { status: 200, headers: { "Content-Type": "image/png" } }),
    );

    try {
      render(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[{ id: "image-1", kind: "image", sourceUrl: "/file/attachments/1/photo.png", filename: "photo.png" }]}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Download photo.png" }));

      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
      expect(clickedAnchors).toEqual([]);
      expect(toastSpy).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = originalMatchMedia;
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("falls back to direct download on touch devices when canShare rejects the image file", async () => {
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as typeof window.matchMedia;

    const shareSpy = vi.fn();
    const canShareSpy = vi.fn(() => false);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Blob(["svg-bytes"]), { status: 200, headers: { "Content-Type": "image/svg+xml" } }),
    );

    try {
      render(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[{ id: "image-1", kind: "image", sourceUrl: "/file/attachments/1/icon.svg", filename: "icon.svg" }]}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Download icon.svg" }));

      await waitFor(() => expect(clickedAnchors).toEqual([{ href: "/file/attachments/1/icon.svg", download: "icon.svg" }]));
      expect(shareSpy).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = originalMatchMedia;
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("shares the full-resolution original attachment on touch devices for motion photos", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query: string) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })) as typeof window.matchMedia;

    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn(() => true);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(new Blob(["heic-bytes"]), { status: 200, headers: { "Content-Type": "image/heic" } }));

    const stillAttachment = create(AttachmentSchema, {
      name: "attachments/live-still",
      filename: "IMG_0001.HEIC",
      type: "image/heic",
      motionMedia: create(MotionMediaSchema, {
        family: MotionMediaFamily.APPLE_LIVE_PHOTO,
        role: MotionMediaRole.STILL,
        groupId: "group-1",
      }),
    });

    try {
      render(
        <PreviewImageDialog
          open
          onOpenChange={vi.fn()}
          items={[
            {
              id: "group-1",
              kind: "motion",
              posterUrl: "/file/attachments/live-still/IMG_0001.HEIC?thumbnail=true",
              motionUrl: "/file/attachments/live-video/IMG_0001.MOV",
              filename: "IMG_0001.HEIC",
              attachments: [stillAttachment],
            },
          ]}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Download IMG_0001.HEIC" }));

      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
      expect(fetchSpy).toHaveBeenCalledWith(
        `${window.location.origin}/file/attachments/live-still/IMG_0001.HEIC`,
        expect.objectContaining({ credentials: "same-origin" }),
      );
      const [payload] = shareSpy.mock.calls[0] as [ShareData];
      expect(payload.files?.[0]?.name).toBe("IMG_0001.HEIC");
      expect(payload.files?.[0]?.type).toBe("image/heic");
    } finally {
      window.matchMedia = originalMatchMedia;
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("derives a filename from the URL or data URI when only the generic Image name is provided", () => {
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });

    const { rerender } = render(<PreviewImageDialog open onOpenChange={vi.fn()} imgUrls={["/file/attachments/1/sunset%20beach.webp"]} />);

    fireEvent.click(screen.getByRole("button", { name: "Download sunset beach.webp" }));
    expect(clickedAnchors).toEqual([{ href: "/file/attachments/1/sunset%20beach.webp", download: "sunset beach.webp" }]);

    rerender(<PreviewImageDialog open onOpenChange={vi.fn()} imgUrls={["data:image/png;base64,iVBORw0KGgo="]} />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(clickedAnchors[1]).toEqual({ href: "data:image/png;base64,iVBORw0KGgo=", download: "image.png" });
  });

  it("fetches cross-origin images as a blob to trigger a real download", async () => {
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(new Blob(["img"], { type: "image/webp" }), { status: 200, headers: { "Content-Type": "image/webp" } }),
      );
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:https://example.local/downloaded-image");
    const revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "ext-1", kind: "image", sourceUrl: "https://cdn.example.com/media?id=42", filename: "Vacation" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download Vacation" }));

    await waitFor(() => expect(clickedAnchors).toHaveLength(1));
    expect(fetchSpy).toHaveBeenCalledWith("https://cdn.example.com/media?id=42", {});
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickedAnchors[0]).toEqual({
      href: "blob:https://example.local/downloaded-image",
      download: "Vacation.webp",
    });
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled();
  });

  it("falls back to opening a cross-origin image in a new tab when CORS fetch fails, and reports blocked popups", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);
    const toastSpy = vi.spyOn(toast, "add").mockImplementation(() => "");

    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "ext-2", kind: "image", sourceUrl: "https://cdn.example.com/photo.png", filename: "photo.png" }]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download photo.png" }));

    await waitFor(() => expect(openSpy).toHaveBeenCalledWith("https://cdn.example.com/photo.png", "_blank", "noopener,noreferrer"));
    expect(toastSpy).not.toHaveBeenCalled();

    openSpy.mockReturnValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: "Download photo.png" }));

    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({ type: "danger" })));
  });

  it("downloads the original attachment instead of the thumbnail for motion photos", () => {
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const clickedAnchors: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedAnchors.push({ href: this.getAttribute("href") ?? "", download: this.download });
    });

    const stillAttachment = create(AttachmentSchema, {
      name: "attachments/live-still",
      filename: "IMG_0001.HEIC",
      type: "image/heic",
      motionMedia: create(MotionMediaSchema, {
        family: MotionMediaFamily.APPLE_LIVE_PHOTO,
        role: MotionMediaRole.STILL,
        groupId: "group-1",
      }),
    });

    render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[
          {
            id: "group-1",
            kind: "motion",
            posterUrl: "/file/attachments/live-still/IMG_0001.HEIC?thumbnail=true",
            motionUrl: "/file/attachments/live-video/IMG_0001.MOV",
            filename: "IMG_0001.HEIC",
            attachments: [stillAttachment],
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download IMG_0001.HEIC" }));

    expect(clickedAnchors).toEqual([
      {
        href: `${window.location.origin}/file/attachments/live-still/IMG_0001.HEIC`,
        download: "IMG_0001.HEIC",
      },
    ]);
  });

  it("does not show the bottom download button for videos or unsafe URLs", () => {
    const { rerender } = render(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "video-1", kind: "video", sourceUrl: "/video.mp4", posterUrl: "/poster.jpg", filename: "video.mp4" }]}
      />,
    );

    expect(screen.queryByRole("button", { name: /download/i })).not.toBeInTheDocument();

    rerender(
      <PreviewImageDialog
        open
        onOpenChange={vi.fn()}
        items={[{ id: "bad-1", kind: "image", sourceUrl: "javascript:alert(1)", filename: "evil.png" }]}
      />,
    );

    expect(screen.queryByRole("button", { name: /download/i })).not.toBeInTheDocument();
  });
});
