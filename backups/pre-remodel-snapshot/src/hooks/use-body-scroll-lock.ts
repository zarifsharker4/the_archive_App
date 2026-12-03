import { useEffect } from "react";

/**
 * Freeze the page behind a modal.
 *
 * Touch devices scroll the document "through" an overlay when only the overlay
 * itself has `overflow: hidden`, so a swipe on a modal's backdrop drags the
 * feed underneath it. Setting `overflow: hidden` on both `<html>` and `<body>`
 * while a modal is open — and restoring the exact previous values on close —
 * locks that scroll without the layout jump that comes from forcing
 * `position: fixed` on the body.
 *
 * Radix/vaul overlays already handle this; this hook is for hand-rolled modals.
 */
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const { body, documentElement } = document;
    const previousBody = body.style.overflow;
    const previousHtml = documentElement.style.overflow;

    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";

    return () => {
      body.style.overflow = previousBody;
      documentElement.style.overflow = previousHtml;
    };
  }, [active]);
}
