import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { useComposerDraftStore } from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const KEY = "t3code:opened-queued-messages";
const Opened = Schema.Record(Schema.String, Schema.Number);

/**
 * When the queued message of an edit was last written as the edit opened it. It is kept beside the
 * edit's saved draft: one reopened after a restart builds on that text, not on what came since.
 */
export function readOpenedAt(draftId: string): DateTime.Utc | undefined {
  const millis = readLocalStorageValue(KEY, {}, Opened)[draftId];
  return millis === undefined ? undefined : DateTime.makeUnsafe(millis);
}

export function rememberOpenedAt(draftId: string, openedAt: DateTime.Utc | undefined): void {
  // An edit that ended leaves its entry behind. One whose draft is still there may be reopened.
  const drafts = useComposerDraftStore.getState().draftsByThreadKey;
  writeLocalStorageValue(
    KEY,
    ({ [draftId]: _, ...others }) => ({
      ...Object.fromEntries(Object.entries(others).filter(([id]) => id in drafts)),
      ...(openedAt === undefined ? {} : { [draftId]: DateTime.toEpochMillis(openedAt) }),
    }),
    {},
    Opened,
  );
}
