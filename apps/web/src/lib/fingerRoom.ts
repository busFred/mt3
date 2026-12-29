import { listenInAppWindows } from "./appWindows";

const FINGER_ROOM_ATTRIBUTE = "data-finger-room";
/** The click of a tap comes right after the finger leaves; rows must not move away under it. */
const TAP_IS_OVER_MS = 300;
/** Windows can still give the old position at the moment it reports a change. */
const POSITION_SETTLED_MS = 1000;

/**
 * Marks the page while its rows and buttons should have room for a finger: on a tablet, or a laptop
 * folded into one, whose last pointer was no mouse. A tap in laptop mode changes nothing.
 * Windows with a dragged-out tab copy the mark from this page.
 */
export function trackFingerRoom(): () => void {
  const root = document.documentElement;
  const coarse = window.matchMedia("(pointer: coarse)");
  let tablet = coarse.matches;
  /** It can fold, so from here on its position is known without the media query. */
  let folds = false;
  let mouse = false;
  let fingerTimer: number | undefined;
  let settledTimer: number | undefined;

  const show = () => {
    root.toggleAttribute(FINGER_ROOM_ATTRIBUTE, tablet && !mouse);
  };
  const check = async () => {
    const laptop = await window.desktopBridge?.isInLaptopPosition?.().catch(() => null);
    if (laptop) folds = true;
    tablet = !laptop && (coarse.matches || (folds && laptop === false));
    show();
  };
  const onPosition = () => {
    window.clearTimeout(settledTimer);
    settledTimer = window.setTimeout(() => void check(), POSITION_SETTLED_MS);
    void check();
  };
  const onMouse = (event: Event) => {
    if ((event as PointerEvent).pointerType !== "mouse") return;
    window.clearTimeout(fingerTimer);
    if (mouse) return;
    mouse = true;
    show();
  };
  const onRelease = (event: Event) => {
    if ((event as PointerEvent).pointerType === "mouse") return;
    window.clearTimeout(fingerTimer);
    fingerTimer = window.setTimeout(() => {
      mouse = false;
      void check();
    }, TAP_IS_OVER_MS);
  };

  show();
  void check();
  coarse.addEventListener("change", onPosition);
  const options = { capture: true, passive: true };
  const stops = [
    listenInAppWindows("pointermove", onMouse, options),
    listenInAppWindows("pointerdown", onMouse, options),
    listenInAppWindows("pointerup", onRelease, options),
    listenInAppWindows("pointercancel", onRelease, options),
    () => coarse.removeEventListener("change", onPosition),
  ];
  return () => {
    window.clearTimeout(fingerTimer);
    window.clearTimeout(settledTimer);
    root.removeAttribute(FINGER_ROOM_ATTRIBUTE);
    for (const stop of stops) stop();
  };
}
