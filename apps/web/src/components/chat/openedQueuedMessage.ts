import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const KEY = "t3code:opened-queued-messages";
const Opened = Schema.Record(Schema.String, Schema.Number);
/** An edit that ended elsewhere leaves its entry behind; only the latest are worth keeping. */
const MOST = 50;

/**
 * When the queued message of an edit was last written as the edit opened it. It is kept beside the
 * edit's saved draft: one reopened after a restart builds on that text, not on what came since.
 */
export function readOpenedAt(draftId: string): DateTime.Utc | undefined {
  const millis = readLocalStorageValue(KEY, {}, Opened)[draftId];
  return millis === undefined ? undefined : DateTime.makeUnsafe(millis);
}

export function rememberOpenedAt(draftId: string, openedAt: DateTime.Utc | undefined): void {
  writeLocalStorageValue(
    KEY,
    ({ [draftId]: _, ...others }) => ({
      ...Object.fromEntries(Object.entries(others).slice(1 - MOST)),
      ...(openedAt === undefined ? {} : { [draftId]: DateTime.toEpochMillis(openedAt) }),
    }),
    {},
    Opened,
  );
}
