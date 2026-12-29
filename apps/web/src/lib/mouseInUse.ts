const MOUSE_IN_USE_ATTRIBUTE = "data-mouse-in-use";

/** Marks the page while a mouse was the last pointer on it, for the `finger` variant in index.css. */
export function syncMouseInUseAttribute(target: Window): () => void {
  const root = target.document.documentElement;
  const update = (event: PointerEvent) => {
    const isMouse = event.pointerType === "mouse";
    if (root.hasAttribute(MOUSE_IN_USE_ATTRIBUTE) !== isMouse) {
      root.toggleAttribute(MOUSE_IN_USE_ATTRIBUTE, isMouse);
    }
  };
  const options = { capture: true, passive: true };
  target.addEventListener("pointermove", update, options);
  target.addEventListener("pointerdown", update, options);
  return () => {
    target.removeEventListener("pointermove", update, options);
    target.removeEventListener("pointerdown", update, options);
  };
}
