import type { PointerEvent as ReactPointerEvent } from "react";

/** Follows a press until it ends. Nothing is kept when the system takes it away. */
export function followPress(
  event: ReactPointerEvent<HTMLElement>,
  onMove: (dx: number, dy: number) => void,
  onEnd: (kept: boolean) => void,
): void {
  if (event.button !== 0) return;
  // Keeps the keyboard in the message box and selects no text.
  event.preventDefault();
  const target: HTMLElement = event.currentTarget;
  const { pointerId, clientX, clientY } = event;
  target.setPointerCapture(pointerId);
  const ends = new AbortController();
  const follow = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    if (next.type !== "lostpointercapture") onMove(next.clientX - clientX, next.clientY - clientY);
    if (next.type === "pointermove") return;
    ends.abort();
    onEnd(next.type === "pointerup");
  };
  for (const type of ["pointermove", "pointerup", "lostpointercapture"] as const) {
    target.addEventListener(type, follow, { signal: ends.signal });
  }
}
