import { POINTER_METHOD, REST_MS, REST_PX } from "./protocol.ts";

// The host sees no pointer over a frame, so the page says when it rests. Once the reader works in
// the page it says nothing until the pointer has left and come back.
if (window.parent !== window) {
  const WHEEL_MS = 100;
  let at;
  let timer;
  let wheelTimer;
  let wheeling = false;
  let working = false;

  const post = (state) =>
    window.parent.postMessage({ jsonrpc: "2.0", method: POINTER_METHOD, params: { state } }, "*");
  const work = (event) => {
    if (!event.isTrusted) return;
    working = true;
    clearTimeout(timer);
  };
  const options = { capture: true, passive: true };

  window.addEventListener(
    "pointermove",
    ({ pointerType, buttons, screenX, screenY }) => {
      // Screen positions: enlarging the page moves it under a pointer that stands still.
      if (at && Math.hypot(screenX - at.x, screenY - at.y) <= REST_PX) return;
      at = { x: screenX, y: screenY };
      clearTimeout(timer);
      if (pointerType === "touch" || buttons !== 0 || working || document.fullscreenElement) return;
      timer = setTimeout(post, REST_MS, "rest");
    },
    options,
  );
  for (const type of ["pointerdown", "keydown", "input"])
    window.addEventListener(type, work, options);
  window.addEventListener(
    "wheel",
    () => {
      clearTimeout(timer);
      wheeling = true;
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheeling = false;
        if (!working) post("wheel");
      }, WHEEL_MS);
    },
    options,
  );
  window.addEventListener(
    "scroll",
    (event) => {
      if (wheeling) work(event);
    },
    options,
  );
  document.documentElement.addEventListener("pointerleave", () => {
    clearTimeout(timer);
    at = undefined;
    working = false;
  });
}
