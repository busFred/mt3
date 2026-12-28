import type { PointerEvent as ReactPointerEvent } from "react";
import { followPress } from "./followPress";

const MARGIN = 8;
const NOT_A_HANDLE = "button, a, input, textarea, select, [role='tab'], [data-comment-text]";

/** Moves a popup by a press on its empty places, and keeps it inside the window. */
export function movePopup(
  event: ReactPointerEvent<HTMLElement>,
  titleBarHeight: number,
  onMove: (place: DOMRect) => void,
): void {
  if (event.target instanceof Element && event.target.closest(NOT_A_HANDLE)) return;
  const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
  const { clientWidth, clientHeight } = event.currentTarget.ownerDocument.documentElement;
  const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  followPress(
    event,
    (dx, dy) =>
      onMove(
        new DOMRect(
          within(left + dx, MARGIN, clientWidth - width - MARGIN),
          within(top + dy, Math.max(MARGIN, titleBarHeight), clientHeight - height - MARGIN),
        ),
      ),
    () => {},
  );
}
