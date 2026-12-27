import { observeResize } from "./observeResize";

/**
 * Attached only while a tab is active. The strip often has no width yet when the pane mounts, and
 * the tabs before this one grow when their titles arrive, so it is brought back whenever the strip
 * or its tabs change size. Not once the user scrolled it away.
 */
export function keepTabInView(tab: HTMLElement | null): (() => void) | undefined {
  const list = tab?.closest<HTMLElement>("[role=tablist]");
  if (!tab || !list) return;
  // The terminals' list scrolls itself.
  const strip = tab.closest<HTMLElement>("[data-chat-pane-tabs]") ?? list;
  const isInView = () => {
    const own = tab.getBoundingClientRect();
    const view = strip.getBoundingClientRect();
    // Zoom leaves fractions of a pixel after a scroll.
    return own.left > view.left - 1 && own.right < view.right + 1;
  };
  let keep = true;
  const onScroll = () => {
    keep = isInView();
  };
  strip.addEventListener("scroll", onScroll, { passive: true });
  const stopObserving = observeResize([...new Set([strip, list, tab])], () => {
    if (keep && !isInView()) tab.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  return () => {
    strip.removeEventListener("scroll", onScroll);
    stopObserving();
  };
}
