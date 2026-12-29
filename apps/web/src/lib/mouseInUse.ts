import { listenInAppWindows } from "./appWindows";

const MOUSE_IN_USE_ATTRIBUTE = "data-mouse-in-use";
/** The click of a tap comes right after the finger leaves; rows must not move away under it. */
const TAP_IS_OVER_MS = 300;

/**
 * Marks the page while a mouse was the last pointer on it, for the `finger` variant and the tablet
 * sizes in index.css. Windows with a dragged-out tab copy the mark from this page.
 */
export function trackMouseInUse(): () => void {
  const root = document.documentElement;
  let fingerTimer: number | undefined;
  const onMouse = (event: Event) => {
    if ((event as PointerEvent).pointerType !== "mouse") return;
    window.clearTimeout(fingerTimer);
    if (!root.hasAttribute(MOUSE_IN_USE_ATTRIBUTE)) root.setAttribute(MOUSE_IN_USE_ATTRIBUTE, "");
  };
  const onRelease = (event: Event) => {
    if ((event as PointerEvent).pointerType === "mouse") return;
    if (!root.hasAttribute(MOUSE_IN_USE_ATTRIBUTE)) return;
    window.clearTimeout(fingerTimer);
    fingerTimer = window.setTimeout(
      () => root.removeAttribute(MOUSE_IN_USE_ATTRIBUTE),
      TAP_IS_OVER_MS,
    );
  };
  const options = { capture: true, passive: true };
  const stops = [
    listenInAppWindows("pointermove", onMouse, options),
    listenInAppWindows("pointerdown", onMouse, options),
    listenInAppWindows("pointerup", onRelease, options),
    listenInAppWindows("pointercancel", onRelease, options),
  ];
  return () => {
    window.clearTimeout(fingerTimer);
    for (const stop of stops) stop();
  };
}
