import { Button, Tooltip } from "@usememos/ui";
import { ArrowUpIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslate } from "@/utils/i18n";

const SCROLL_THRESHOLD_PX = 400;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Floating button pinned to the bottom-end corner once the page scrolls past a threshold.
 * Returns the viewport to the top while honoring reduced-motion preferences.
 */
const BackToTopButton = () => {
  const t = useTranslate();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const updateVisibility = () => {
      setVisible(window.scrollY > SCROLL_THRESHOLD_PX);
    };

    updateVisibility();
    window.addEventListener("scroll", updateVisibility, { passive: true });
    return () => window.removeEventListener("scroll", updateVisibility);
  }, []);

  const handleClick = () => {
    const prefersReducedMotion = window.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

  if (!visible) {
    return null;
  }

  const label = t("router.back-to-top");

  return (
    <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] end-4 z-10 print:hidden transition-[opacity,transform] duration-(--mu-duration-fade) ease-(--mu-ease-out) starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:end-6">
      <Tooltip.Root>
        <Tooltip.Trigger
          render={<Button variant="neutral" shape="pill" icon={<ArrowUpIcon />} aria-label={label} onClick={handleClick} />}
        />
        <Tooltip.Popup side="top" align="end" positionMethod="fixed">
          {label}
        </Tooltip.Popup>
      </Tooltip.Root>
    </div>
  );
};

export default BackToTopButton;
