import {
  type EverywhereEntry,
  type EverywhereSettings,
  parseWorkspaceEntryKey,
} from "@t3tools/contracts/everywhereSettings";
import * as Option from "effect/Option";

import {
  changeWorkspace,
  decodePin,
  hasRoomForThreads,
  pinToken,
  readWorkspaceRecords,
  type WorkspaceRecord,
} from "./workspaces.ts";

/**
 * Where a group is pinned is one entry for each window, beside the pins of the workspaces' sessions:
 * under this id for the main window, under its own for a workspace. Nothing names a workspace "main",
 * so older versions keep the entries and list none.
 */
export const MAIN_WINDOW = "main";

/** Older than anything a person did, on any computer. */
const BEFORE_ALL = "1970-01-01T00:00:00.000Z";

const GROUP = "group/";
const groupItem = (groupId: string) => `${GROUP}${groupId}`;
const machineItem = (machineId: string) => `machine/${machineId}`;
const keyOf = (windowId: string, item: string) => `workspace.${windowId}.pin.${pinToken(item)}`;

/** The pinned groups of a window, each with the key it stands at. Null: below all that have one. */
export type GroupPins = ReadonlyMap<string, string | null>;

export function readGroupPins(entries: EverywhereSettings, windowId: string): GroupPins {
  const pins = new Map<string, string | null>();
  for (const [key, { value }] of Object.entries(entries)) {
    const parsed = value === undefined ? null : parseWorkspaceEntryKey(key);
    if (parsed === null || !("pin" in parsed) || parsed.workspaceId !== windowId) continue;
    const pin = Option.getOrUndefined(decodePin(value));
    if (pin?.item.startsWith(GROUP) && !pin.unpinned) {
      pins.set(pin.item.slice(GROUP.length), pin.orderKey);
    }
  }
  return pins;
}

export const readGroupEntry = (
  entries: EverywhereSettings,
  windowId: string,
  groupId: string,
): EverywhereEntry | undefined => entries[keyOf(windowId, groupItem(groupId))];

export const placeGroups = (
  entries: EverywhereSettings,
  windowId: string,
  places: GroupPins,
  now: number,
): EverywhereSettings =>
  [...places].reduce(
    (current, [groupId, orderKey]) =>
      changeWorkspace(current, windowId, { kind: "pin", item: groupItem(groupId), orderKey }, now),
    entries,
  );

/** Kept for good: a removed entry is forgotten, and an old copy would bring the pin back. */
export const unpinGroup = (
  entries: EverywhereSettings,
  windowId: string,
  groupId: string,
  now: number,
): EverywhereSettings =>
  changeWorkspace(
    entries,
    windowId,
    { kind: "unpin", item: groupItem(groupId), keepsNote: true },
    now,
  );

const windowsOf = (entries: EverywhereSettings) => [
  { id: MAIN_WINDOW, workspace: null },
  ...readWorkspaceRecords(entries).map((workspace) => ({ id: workspace.id, workspace })),
];

/** For a group that was dissolved. Also where it had no entry, so that none is taken over later. */
export function forgetGroup(
  entries: EverywhereSettings,
  groupId: string,
  now: number,
): EverywhereSettings {
  const windows = windowsOf(entries);
  const hasRoom = hasRoomForThreads(entries, windows.length);
  return windows
    .filter(({ id }) => hasRoom || readGroupEntry(entries, id, groupId) !== undefined)
    .reduce(
      (current, { id }) =>
        changeWorkspace(
          current,
          id,
          { kind: "unpin", item: groupItem(groupId), keepsNote: false },
          now,
        ),
      entries,
    );
}

interface Session {
  readonly id: string;
  /** In the main window. */
  readonly pinnedAt?: unknown;
  readonly pinOrderKey?: string | null | undefined;
}

/** Where the first of these sessions is pinned in a window. Undefined when none is. */
function firstPlace(
  workspace: WorkspaceRecord | null,
  sessions: ReadonlyArray<Session>,
): string | null | undefined {
  const ids = new Set(sessions.map(({ id }) => id));
  const places =
    workspace === null
      ? sessions.flatMap(({ pinnedAt, pinOrderKey }) =>
          pinnedAt == null ? [] : [pinOrderKey ?? null],
        )
      : [...workspace.pins].flatMap(([item, pin]) =>
          pin !== null &&
          !workspace.hidden.has(item) &&
          !item.startsWith(GROUP) &&
          ids.has(item.slice(item.indexOf("/") + 1))
            ? [pin.orderKey]
            : [],
        );
  return places.length === 0
    ? undefined
    : (places.flatMap((orderKey) => orderKey ?? []).sort()[0] ?? null);
}

/** A new group stands where the first of the sessions it is made of is pinned, in each window. */
export const placeNewGroup = (
  entries: EverywhereSettings,
  groupId: string,
  sessions: ReadonlyArray<Session>,
  now: number,
): EverywhereSettings =>
  windowsOf(entries).reduce((current, { id, workspace }) => {
    const orderKey = firstPlace(workspace, sessions);
    return orderKey === undefined
      ? current
      : placeGroups(current, id, new Map([[groupId, orderKey]]), now);
  }, entries);

/** Whether the groups of a machine's sessions have their entries; see `takeOverGroupPins`. */
export const areGroupPinsTakenOver = (entries: EverywhereSettings, machineId: string): boolean =>
  entries[keyOf(MAIN_WINDOW, machineItem(machineId))] !== undefined;

/**
 * Before groups had a pin, one stood in Pinned with any of its sessions, where the first of them was.
 * Once for each machine, its groups get an entry for the place they had. `windows` has what each one
 * lists in Pinned by the sessions' pins, from top to bottom.
 */
export function takeOverGroupPins(
  entries: EverywhereSettings,
  machineIds: ReadonlyArray<string>,
  windows: ReadonlyMap<
    string,
    ReadonlyArray<
      Omit<Session, "id"> & {
        readonly environmentId: string;
        readonly group?: { readonly id: string } | null | undefined;
      }
    >
  >,
): EverywhereSettings {
  const due = new Set(machineIds.filter((id) => !areGroupPinsTakenOver(entries, id)));
  let next = entries;
  for (const [windowId, listed] of windows) {
    const groupIds = new Set(
      listed.flatMap(({ environmentId, group, pinnedAt }) =>
        group && pinnedAt != null && due.has(environmentId) ? [group.id] : [],
      ),
    );
    for (const groupId of groupIds) {
      const orderKey = listed.find(({ group }) => group?.id === groupId)?.pinOrderKey ?? null;
      const item = groupItem(groupId);
      next = changeWorkspace(
        next,
        windowId,
        { kind: "pin", item, orderKey, copiedFrom: BEFORE_ALL },
        0,
      );
    }
  }
  // A note older versions keep: they take it for a session that is not pinned.
  for (const machineId of due) {
    next = changeWorkspace(
      next,
      MAIN_WINDOW,
      { kind: "unpin", item: machineItem(machineId), keepsNote: true },
      0,
    );
  }
  return next;
}
