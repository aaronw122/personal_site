import type { PointerEvent as ReactPointerEvent } from "react";

export function trackPointer(e: ReactPointerEvent, onMove: (ev: PointerEvent) => void, onUp?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  const up = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", up);
    document.body.classList.remove("cplay-dragging");
    onUp?.();
  };
  document.body.classList.add("cplay-dragging");
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", up);
}
