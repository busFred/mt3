import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type EverywhereSettings, isWorkspaceEntry } from "@t3tools/contracts/everywhereSettings";
import { type GroupPins, MAIN_WINDOW, readGroupPins } from "@t3tools/shared/groupPins";
import {
  changeWorkspace,
  forgetThread,
  hasRoomForThreads,
  readWorkspaceRecords,
  removeWorkspace,
  type WorkspaceColor,
  WORKSPACE_COLORS,
  type WorkspaceEntryChange,
  workspaceMark,
  type WorkspaceRecord,
  writeWorkspace,
} from "@t3tools/shared/workspaces";
import * as Atom from "effect/reactivity/Atom";

import { getClientSettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  everywhereEntriesAtom,
  everywhereLoadedAtom,
  everywhereReadingAtom,
} from "../settingsWindow/everywhere/copyAtoms";
import { changeEverywhereEntries } from "../settingsWindow/everywhere/everywhereStore";
import type { Workspace, WorkspaceChange, WorkspaceId, WorkspaceInput } from "./types";

// Entries name a thread `<machine>/<thread>`; the app's lists use scoped thread keys.
function threadItem(threadKey: string): string | null {
  const ref = parseScopedThreadKey(threadKey);
  return ref === null ? null : `${ref.environmentId}/${ref.threadId}`;
}
function threadKeyOf(item: string): string {
  const slash = item.indexOf("/");
  return scopedThreadKey({
    environmentId: EnvironmentId.make(item.slice(0, slash)),
    threadId: ThreadId.make(item.slice(slash + 1)),
  });
}
const isThreadItem = (item: string) => /^[^/]+\/.+/s.test(item);
const threadKeys = (items: ReadonlySet<string>) =>
  new Set([...items].filter(isThreadItem).map(threadKeyOf));

const fromRecord = (record: WorkspaceRecord): Workspace => ({
  ...record,
  threads: threadKeys(record.threads),
  hidden: threadKeys(record.hidden),
  pins: new Map(
    [...record.pins].flatMap(([item, pin]) =>
      isThreadItem(item) ? [[threadKeyOf(item), pin] as const] : [],
    ),
  ),
});

/** Changes only when a workspace does, though the entries also carry every setting. */
export const workspaceVersionAtom = Atom.make((get) =>
  Object.entries(get(everywhereEntriesAtom))
    .filter(([key]) => isWorkspaceEntry(key))
    .map(([key, entry]) => `${key}\n${JSON.stringify(entry)}`)
    .sort()
    .join("\n"),
).pipe(Atom.withLabel("web-workspace-version"));

const recordsAtom = Atom.make((get) => {
  get(workspaceVersionAtom);
  return readWorkspaceRecords(get.once(everywhereEntriesAtom));
}).pipe(Atom.keepAlive, Atom.withLabel("web-workspace-records"));

const workspacesAtom = Atom.make((get): ReadonlyArray<Workspace> =>
  get(recordsAtom).map(fromRecord),
).pipe(Atom.keepAlive, Atom.withLabel("web-workspaces"));

export const useWorkspaces = (): ReadonlyArray<Workspace> => useAtomValue(workspacesAtom);

export function useWorkspace(id: WorkspaceId | null): Workspace | null {
  const workspaces = useAtomValue(workspacesAtom);
  return workspaces.find((entry) => entry.id === id) ?? null;
}

export const readWorkspaces = (): ReadonlyArray<Workspace> => appAtomRegistry.get(workspacesAtom);

export const readWorkspace = (id: WorkspaceId): Workspace | null =>
  readWorkspaces().find((entry) => entry.id === id) ?? null;

/** The user can switch workspaces off. They are kept, and nothing shows them. */
export const areWorkspacesOff = (): boolean => getClientSettings().workspacesShown === "off";

/** Until then a workspace that is missing may only be unread. */
export const areWorkspacesLoaded = (): boolean => appAtomRegistry.get(everywhereLoadedAtom);

const changesAtom = Atom.make((get) => ({
  workspaces: get(workspacesAtom),
  loaded: get(everywhereLoadedAtom),
})).pipe(Atom.withLabel("web-workspace-changes"));

const groupPinsAtom = Atom.family((windowId: string) =>
  Atom.make((get) => {
    get(workspaceVersionAtom);
    return readGroupPins(get.once(everywhereEntriesAtom), windowId);
  }).pipe(Atom.withLabel(`web-group-pins:${windowId}`)),
);

/** The pinned groups of a window. Their sessions' own pins say nothing about them. */
export const readPinnedGroups = (workspaceId: WorkspaceId | null): GroupPins =>
  appAtomRegistry.get(groupPinsAtom(workspaceId ?? MAIN_WINDOW));

/** `readPinnedGroups` for a list. Null while they are read, when a group could stand anywhere. */
export function usePinnedGroups(workspaceId: WorkspaceId | null): GroupPins | null {
  const pins = useAtomValue(groupPinsAtom(workspaceId ?? MAIN_WINDOW));
  return useAtomValue(everywhereReadingAtom) ? null : pins;
}

/** `changeEverywhereEntries` for the pins of groups, which the main window has too. */
export const changePinEntries: typeof changeEverywhereEntries = (change, options) =>
  changeEverywhereEntries(change, options);

/** Runs `listener` when any workspace changed, appeared or went, and once they are loaded. */
export const subscribeWorkspaces = (listener: () => void): (() => void) =>
  appAtomRegistry.subscribe(changesAtom, listener);

/** For a new workspace: one no other has, as long as there is one. */
export function freeWorkspaceColor(): WorkspaceColor {
  const used = readWorkspaces().map((workspace) => workspaceMark(workspace).color);
  const uses = (color: WorkspaceColor) =>
    used.filter((other) => other === WORKSPACE_COLORS[color]).length;
  const colors = Object.keys(WORKSPACE_COLORS) as Array<WorkspaceColor>;
  return colors.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}

export function createWorkspace({ threads = [], ...input }: WorkspaceInput): WorkspaceId {
  const id = randomUUID();
  const items = new Set(threads.flatMap((threadKey) => threadItem(threadKey) ?? []));
  changeEverywhereEntries((entries, now) =>
    writeWorkspace(
      entries,
      {
        ...input,
        id,
        threads: items,
        hidden: new Set(),
        pins: new Map(),
        copiesPinsBefore: null,
      },
      now,
    ),
  );
  return id;
}

function entryChange(change: WorkspaceChange): WorkspaceEntryChange | null {
  switch (change.kind) {
    case "name":
    case "color":
    case "copiesPinsBefore":
      return change;
    case "addProject":
      return { kind: "project", project: change.project };
    case "removeProject":
      return { kind: "remove", member: "project", item: change.key };
  }
  const item = threadItem(change.threadKey);
  if (item === null) return null;
  switch (change.kind) {
    case "addThread":
      return { kind: "thread", item };
    case "removeThread":
      return { kind: "remove", member: "thread", item };
    case "hideThread":
      return { kind: "hidden", item };
    case "showThread":
      return { kind: "remove", member: "hidden", item };
    case "pinThread":
      return {
        kind: "pin",
        item,
        orderKey: change.orderKey,
        ...(change.copiedFrom !== undefined && { copiedFrom: change.copiedFrom }),
      };
    case "unpinThread":
      return { kind: "unpin", item, keepsNote: change.keepsNote };
  }
}

export function editWorkspace(id: WorkspaceId, ...changes: ReadonlyArray<WorkspaceChange>): void {
  changeEverywhereEntries((entries, now) =>
    changes.reduce<EverywhereSettings>((current, change) => {
      const next = entryChange(change);
      return next === null ? current : changeWorkspace(current, id, next, now);
    }, entries),
  );
}

/** Removes the grouping only. `undo` brings it back as it was. */
export function deleteWorkspace(id: WorkspaceId): { readonly undo: () => void } {
  const deleted = appAtomRegistry.get(recordsAtom).find((record) => record.id === id);
  changeEverywhereEntries((entries, now) => removeWorkspace(entries, id, now));
  return {
    undo: () => {
      if (deleted === undefined || readWorkspace(id) !== null) return;
      changeEverywhereEntries((entries, now) => writeWorkspace(entries, deleted, now));
    },
  };
}

/** Whether that many more threads can be added, hidden or pinned. */
export const workspacesHaveRoom = (count = 1): boolean =>
  hasRoomForThreads(appAtomRegistry.get(everywhereEntriesAtom), count);

/** For a thread that was deleted. */
export function forgetWorkspaceThread(threadKey: string): void {
  const item = threadItem(threadKey);
  if (item === null) return;
  const isMember = readWorkspaces().some(
    ({ threads, hidden, pins }) =>
      threads.has(threadKey) || hidden.has(threadKey) || pins.has(threadKey),
  );
  if (isMember) changeEverywhereEntries((entries, now) => forgetThread(entries, item, now));
}
