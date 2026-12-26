import type { MouseEvent } from "react";

/**
 * Keeps `part` as high as it is until the mouse leaves `row`. What a click closes would else pull the
 * clicked button away from under it: the part above gets lower, or the list can scroll less far.
 */
export function keepUnderPointer(event: MouseEvent, part: HTMLElement | null, row: Element | null) {
  const { nativeEvent } = event;
  const byMouse = nativeEvent instanceof PointerEvent && nativeEvent.pointerType === "mouse";
  if (!byMouse || !part || !row) return;
  part.style.minHeight = `${part.offsetHeight}px`;
  row.addEventListener("pointerleave", () => part.style.removeProperty("min-height"), {
    once: true,
  });
}
