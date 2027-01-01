export const CITATION_HIGHLIGHT_NAME = "t3-assistant-citation";
const CITATION_PULSE_DURATION_MS = 650;
const CITATION_HIGHLIGHT_HOLD_MS = 1575;
const CITATION_HIGHLIGHT_FADE_MS = 450;
export const CITATION_HIGHLIGHT_TOTAL_MS =
  1.5 * CITATION_PULSE_DURATION_MS + CITATION_HIGHLIGHT_HOLD_MS + CITATION_HIGHLIGHT_FADE_MS;
const CITATION_HIGHLIGHT_OPACITY = "--assistant-citation-highlight-opacity";
const CITATION_HIGHLIGHT_PEAK = 1;

/** Fades the marked words in `root` in and out; the index.css rule paints them meanwhile. */
export function pulseCitation(
  root: HTMLElement,
  pulse: { readonly startedAt: number; readonly reducedMotion: boolean },
): Animation {
  const at = (milliseconds: number) => milliseconds / CITATION_HIGHLIGHT_TOTAL_MS;
  const holdEnd = at(CITATION_HIGHLIGHT_TOTAL_MS - CITATION_HIGHLIGHT_FADE_MS);
  const animation = root.animate(
    pulse.reducedMotion
      ? [
          { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
        ]
      : [
          { offset: 0, [CITATION_HIGHLIGHT_OPACITY]: 0 },
          {
            offset: at(CITATION_PULSE_DURATION_MS * 0.5),
            [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK,
          },
          { offset: at(CITATION_PULSE_DURATION_MS), [CITATION_HIGHLIGHT_OPACITY]: 0 },
          {
            offset: at(CITATION_PULSE_DURATION_MS * 1.5),
            [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK,
          },
          { offset: holdEnd, [CITATION_HIGHLIGHT_OPACITY]: CITATION_HIGHLIGHT_PEAK },
          { offset: 1, [CITATION_HIGHLIGHT_OPACITY]: 0 },
        ],
    { duration: CITATION_HIGHLIGHT_TOTAL_MS, easing: "ease-in-out" },
  );
  animation.id = "t3-assistant-citation-pulse";
  animation.currentTime = Math.max(0, performance.now() - pulse.startedAt);
  return animation;
}

/** Marks words once, on a page that shows them already. */
export function highlightCitedWords(root: HTMLElement, range: Range): void {
  const view = root.ownerDocument.defaultView;
  const registry = view?.CSS?.highlights;
  if (!view?.Highlight || !registry) return;
  const highlight = new view.Highlight(range);
  registry.set(CITATION_HIGHLIGHT_NAME, highlight);
  root.dataset.citationHighlighted = "true";
  const clear = () => {
    if (registry.get(CITATION_HIGHLIGHT_NAME) !== highlight) return;
    registry.delete(CITATION_HIGHLIGHT_NAME);
    delete root.dataset.citationHighlighted;
  };
  const reducedMotion = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
  void pulseCitation(root, { startedAt: performance.now(), reducedMotion }).finished.then(
    clear,
    clear,
  );
}
