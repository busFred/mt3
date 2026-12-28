import * as Schema from "effect/Schema";
import { create } from "zustand";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:composer-heights:v1";
const MAX_SAVED_BOXES = 200;
const SavedHeights = Schema.Record(Schema.String, Schema.Number);

/** Message boxes that the user made higher or lower, by box, the last changed one last. */
const useComposerHeightStore = create<{ readonly heights: Readonly<Record<string, number>> }>(
  () => ({ heights: readLocalStorageValue(STORAGE_KEY, {}, SavedHeights) }),
);

/** The answer box in the large view of a question, one for every question as its window is. */
export const QUESTION_WINDOW_BOX = "question-window";

/** While a question is open its answer has a height of its own, which the message does not take on. */
export const composerBoxKey = (chatKey: string, answers: boolean) =>
  answers ? `${chatKey}?` : chatKey;

/** The height the user gave this message box; null grows with the text. */
export const useComposerHeight = (boxKey: string): number | null =>
  useComposerHeightStore((state) => state.heights[boxKey] ?? null);

export function setComposerHeight(boxKey: string, height: number | null) {
  const { [boxKey]: _, ...others } = useComposerHeightStore.getState().heights;
  const heights =
    height === null
      ? others
      : Object.fromEntries([
          ...Object.entries(others).slice(1 - MAX_SAVED_BOXES),
          [boxKey, height] as const,
        ]);
  useComposerHeightStore.setState({ heights });
  writeLocalStorageValue(STORAGE_KEY, heights, {}, SavedHeights);
}
