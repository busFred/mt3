import { type RefObject, useLayoutEffect } from "react";

import { useClientSettings } from "~/hooks/useSettings";

import { canJustify, justify, release, updateJustified } from "./justifiedText";

/** Whether agents' answers are set in lines of even length. */
export const useJustifiedTextEnabled = (): boolean =>
  useClientSettings((settings) => settings.justifiedText) && canJustify;

/** Fits the paragraphs that `justifiedTree` marked below `ref`, before the page is drawn. */
export function useJustifiedText(
  ref: RefObject<HTMLElement | null>,
  { enabled, streamed }: { enabled: boolean; streamed: boolean },
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measures and rewrites the laid out text, which React does not know.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!enabled) return release(element);
    return justify(element, streamed);
  }, [ref, enabled, streamed]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fits new text in the frame it arrives in, before the list measures its row.
  useLayoutEffect(() => {
    if (enabled && ref.current) updateJustified(ref.current);
  });
}
