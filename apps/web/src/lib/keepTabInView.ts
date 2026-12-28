import { observeResize } from "./observeResize";

const stripOf = (tab: HTMLElement) =>
  // The terminals' list scrolls itself.
  tab.closest<HTMLElement>("[data-chat-pane-tabs]") ?? tab.closest<HTMLElement>("[role=tablist]");

/** The open tab sticks to the ends of its strip, so only without that does it stand at its place. */
function atItsPlace<T>(tab: HTMLElement, act: () => T): T {
  if (tab.ownerDocument.defaultView?.getComputedStyle(tab).position !== "sticky") return act();
  tab.style.position = "static";
  const result = act();
  tab.style.position = "";
  return result;
}

export const scrollToTab = (tab: HTMLElement) =>
  atItsPlace(tab, () => tab.scrollIntoView({ block: "nearest", inline: "nearest" }));

/** Shrinks the waiting tabs of a strip to their icons while its tabs do not fit. */
export function fitWaitingTabs(strip: HTMLElement) {
  const list = strip.querySelector("[role=tablist]");
  return observeResize(
    [strip, strip.parentElement, list].filter((e) => e !== null),
    () => {
      delete strip.dataset.short;
      if (strip.scrollWidth > strip.clientWidth) strip.dataset.short = "";
    },
  );
}

/**
 * Attached only while a tab is active. The strip often has no width yet when the pane mounts, and
 * the tabs before this one grow when their titles arrive, so it is brought back whenever the strip
 * or its tabs change size. Not once the user scrolled it away.
 */
export function keepTabInView(tab: HTMLElement | null): (() => void) | undefined {
  const list = tab?.closest<HTMLElement>("[role=tablist]");
  if (!tab || !list) return;
  const strip = stripOf(tab) ?? list;
  const isInView = () => {
    const own = atItsPlace(tab, () => tab.getBoundingClientRect());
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
    if (keep && !isInView()) scrollToTab(tab);
  });
  return () => {
    strip.removeEventListener("scroll", onScroll);
    stopObserving();
  };
}
