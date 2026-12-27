import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";

const KEPT_DISMISSED = 50;

export type NoticeKind = typeof NoticeKind.Type;
const NoticeKind = Schema.Literals([
  "update",
  "trouble",
  "tools",
  "gift",
  "offline",
  /** A machine that was offline. Its title is the machine's name. */
  "back",
]);

/** What a notice is about stays quiet while a dismissed one names it. */
const DismissedNotice = Schema.Struct({
  matters: Schema.Array(Schema.String),
  kind: NoticeKind,
  title: Schema.String,
  at: Schema.Number,
});
export type DismissedNotice = typeof DismissedNotice.Type;

const DISMISSED_KEY = "t3code:dismissed-notices";
const DismissedNotices = Schema.Array(DismissedNotice);
const NONE_DISMISSED: typeof DismissedNotices.Type = [];

const SEEN_KEY = "t3code:seen-notices";
/** Machines whose banner over the message box the user closed. */
const QUIET_BANNERS_KEY = "t3code:quiet-offline-banners";
const Names = Schema.Array(Schema.String);
const NO_NAMES: typeof Names.Type = [];

export const useDismissedNotices = () =>
  useLocalStorage(DISMISSED_KEY, NONE_DISMISSED, DismissedNotices)[0];

export const useSeenMatters = () => useLocalStorage(SEEN_KEY, NO_NAMES, Names);

const changeDismissed = (
  change: (current: typeof DismissedNotices.Type) => typeof DismissedNotices.Type,
) =>
  writeLocalStorageValue(
    DISMISSED_KEY,
    (current: typeof DismissedNotices.Type) => change(current).slice(0, KEPT_DISMISSED),
    NONE_DISMISSED,
    DismissedNotices,
  );

export const addDismissedNotices = (notices: ReadonlyArray<Omit<DismissedNotice, "at">>) => {
  const at = Date.now();
  changeDismissed((current) => [...notices.map((notice) => ({ ...notice, at })), ...current]);
};

export const restoreNotice = (matters: ReadonlyArray<string>) =>
  changeDismissed((current) =>
    current.filter((notice) => !notice.matters.some((matter) => matters.includes(matter))),
  );

/** Once a matter is over, the next one of its kind is news again. */
export function endMatter(matter: string) {
  const dismissed = readLocalStorageValue(DISMISSED_KEY, NONE_DISMISSED, DismissedNotices);
  if (dismissed.some(({ matters }) => matters.includes(matter)))
    changeDismissed((current) =>
      current.map((notice) => ({
        ...notice,
        matters: notice.matters.filter((other) => other !== matter),
      })),
    );
  if (readLocalStorageValue(SEEN_KEY, NO_NAMES, Names).includes(matter))
    writeLocalStorageValue(
      SEEN_KEY,
      (current: typeof Names.Type) => current.filter((other) => other !== matter),
      NO_NAMES,
      Names,
    );
}

export const offlineMatter = (environmentId: EnvironmentId) => `offline:${environmentId}`;

/** Its notice and its banner are over. One that was told of ends as "is back". */
export function endOffline(environmentId: EnvironmentId, label: string, wasShown: boolean) {
  const matter = offlineMatter(environmentId);
  const backMatter = `back:${environmentId}`;
  const wasDismissed = readLocalStorageValue(DISMISSED_KEY, NONE_DISMISSED, DismissedNotices).some(
    ({ matters }) => matters.includes(matter),
  );
  if (wasShown || wasDismissed)
    changeDismissed((current) => [
      { matters: [backMatter], kind: "back", title: label, at: Date.now() },
      ...current.filter(
        ({ matters }) =>
          !matters.includes(backMatter) && !(matters.length === 1 && matters[0] === matter),
      ),
    ]);
  endMatter(matter);
  if (readLocalStorageValue(QUIET_BANNERS_KEY, NO_NAMES, Names).includes(environmentId))
    writeLocalStorageValue(
      QUIET_BANNERS_KEY,
      (current: typeof Names.Type) => current.filter((other) => other !== environmentId),
      NO_NAMES,
      Names,
    );
}

/** The offline banners the user closed, each until its machine is connected again. */
export function useQuietOfflineBanners() {
  const [quiet, setQuiet] = useLocalStorage(QUIET_BANNERS_KEY, NO_NAMES, Names);
  return {
    isQuiet: (environmentId: EnvironmentId) => quiet.includes(environmentId),
    quietBanner: (environmentId: EnvironmentId) =>
      setQuiet((current) => [...current.filter((other) => other !== environmentId), environmentId]),
  };
}
