import { fireEvent, render, screen } from "@testing-library/react";
import { Tooltip } from "@usememos/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BackToTopButton from "@/components/BackToTopButton";

vi.mock("@/utils/i18n", () => ({
  useTranslate: () => (key: string) => (key === "router.back-to-top" ? "Back to Top" : key),
}));

const renderBackToTop = () =>
  render(
    <Tooltip.Provider>
      <BackToTopButton />
    </Tooltip.Provider>,
  );

describe("BackToTopButton", () => {
  let scrollY = 0;
  let scrollToSpy: ReturnType<typeof vi.spyOn>;
  const originalMatchMedia = window.matchMedia;

  const setScrollY = (value: number) => {
    scrollY = value;
    fireEvent.scroll(window);
  };

  beforeEach(() => {
    scrollY = 0;
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });
    scrollToSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    scrollToSpy.mockRestore();
    window.matchMedia = originalMatchMedia;
  });

  it("stays hidden at or below the scroll threshold and appears once scrolled past it", () => {
    renderBackToTop();

    expect(screen.queryByRole("button", { name: "Back to Top" })).not.toBeInTheDocument();

    setScrollY(400);
    expect(screen.queryByRole("button", { name: "Back to Top" })).not.toBeInTheDocument();

    setScrollY(401);
    expect(screen.getByRole("button", { name: "Back to Top" })).toBeInTheDocument();

    setScrollY(120);
    expect(screen.queryByRole("button", { name: "Back to Top" })).not.toBeInTheDocument();
  });

  it("appears immediately on mount when the window is already scrolled", () => {
    scrollY = 640;
    renderBackToTop();

    expect(screen.getByRole("button", { name: "Back to Top" })).toBeInTheDocument();
  });

  it("smooth-scrolls to the top when clicked", () => {
    scrollY = 500;
    renderBackToTop();

    fireEvent.click(screen.getByRole("button", { name: "Back to Top" }));

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("uses instant scrolling when reduced motion is preferred", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;
    scrollY = 500;
    renderBackToTop();

    fireEvent.click(screen.getByRole("button", { name: "Back to Top" }));

    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
  });
});
