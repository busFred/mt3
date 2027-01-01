import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import {
  forgetGroup,
  type GroupPins,
  MAIN_WINDOW,
  placeGroups,
  placeNewGroup,
  readGroupEntry,
  readGroupPins,
  unpinGroup,
} from "@t3tools/shared/groupPins";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-react";

import { isListedInSection } from "./components/sidebar/listedInSection";
import { bySessionActivity } from "./components/sidebar/sessionShelves";
import { getClientSettings } from "./hooks/useSettings";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { everywhereReadingAtom } from "./settingsWindow/everywhere/copyAtoms";
import {
  changeEverywhereEntries,
  everywhereEntriesAtom,
} from "./settingsWindow/everywhere/everywhereStore";
import {
  readDelegatedUnderParent,
  readProjects,
  readThreadShell,
  readThreadShells,
  readVisibleThreadShells,
} from "./state/entities";
import { readWorkspace, workspaceVersionAtom } from "./workspaces/data";
import { workspaceThreads } from "./workspaces/members";
import { withWorkspacePin } from "./workspaces/pins";
import { checkRoom } from "./workspaces/threadMenu";
import type { WorkspaceId } from "./workspaces/types";

type Thread = EnvironmentThreadShell;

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

/** False when it does not fit. The user was told, and nothing changed. */
function write(change: (entries: EverywhereSettings, now: number) => EverywhereSettings, m: M) {
  const entries = appAtomRegistry.get(everywhereEntriesAtom);
  const next = change(entries, Date.now());
  if (next === entries) return true;
  const added = Object.keys(next).filter((key) => !(key in entries));
  return checkRoom(added.length, m) && changeEverywhereEntries(change);
}

/** Pins groups at these places of a window, or moves them there, all at once. */
export const pinGroupsAt = (workspaceId: WorkspaceId | null, places: GroupPins, m: M): boolean =>
  write((entries, now) => placeGroups(entries, workspaceId ?? MAIN_WINDOW, places, now), m);

/**
 * Unpins a group of a window. `undo` puts it back where it was, and is false when somebody changed
 * the pin since. Null when it could not be unpinned.
 */
export function unpinGroupOf(
  workspaceId: WorkspaceId | null,
  groupId: string,
  m: M,
): { readonly undo: () => boolean } | null {
  const windowId = workspaceId ?? MAIN_WINDOW;
  const places = new Map([[groupId, readPinnedGroups(workspaceId).get(groupId) ?? null]]);
  if (!write((entries, now) => unpinGroup(entries, windowId, groupId, now), m)) return null;
  const setAt = () =>
    readGroupEntry(appAtomRegistry.get(everywhereEntriesAtom), windowId, groupId)?.setAt;
  const unpinnedAt = setAt();
  return { undo: () => setAt() === unpinnedAt && pinGroupsAt(workspaceId, places, m) };
}

/** Before the sessions are in a new group: it takes the place of the first pinned one. */
export function pinNewGroup(
  group: ThreadGroup,
  sessions: readonly Pick<Thread, "id" | "group" | "pinnedAt" | "pinOrderKey">[],
  m: M,
): boolean {
  if (readThreadShells().some((thread) => thread.group?.id === group.id)) return true;
  const alone = sessions.filter((thread) => !thread.group);
  return write((entries, now) => placeNewGroup(entries, group.id, alone, now), m);
}

/** For a group that was dissolved. */
export const forgetGroupPins = (groupId: string): void =>
  void changeEverywhereEntries((entries, now) => forgetGroup(entries, groupId, now));

export interface GroupPin {
  readonly group: ThreadGroup;
  /** The sessions its row lists, in their order. */
  readonly listed: readonly Thread[];
  /** The ones with a pin of their own, also those that are put away. */
  readonly pinned: readonly Thread[];
  readonly isPinned: boolean;
}

/** The group a session is pinned and unpinned with. Null for one that stands on its own. */
export function groupPinOf(
  target: ScopedThreadRef,
  threads: readonly Thread[],
  isListed: (thread: Thread) => boolean,
  pinnedGroups: GroupPins,
): GroupPin | null {
  const targetKey = scopedThreadKey(target);
  const thread = threads.find(
    ({ environmentId, id }) => scopedThreadKey(scopeThreadRef(environmentId, id)) === targetKey,
  );
  const group = thread?.group;
  if (!group || !isListed(thread)) return null;
  const members = threads.filter((other) => other.group?.id === group.id);
  return {
    group,
    listed: bySessionActivity(members.filter(isListed)),
    pinned: members.filter(({ archivedAt, pinnedAt }) => archivedAt === null && pinnedAt != null),
    isPinned: pinnedGroups.has(group.id),
  };
}

/** `groupPinOf` with the pins of this window. Only the VS Code-like layout pins a group as one. */
export function readGroupPin(
  target: ScopedThreadRef,
  workspaceId: WorkspaceId | null,
): GroupPin | null {
  if (getClientSettings().layoutMode !== "vscode") return null;
  const all = readVisibleThreadShells();
  const workspace = workspaceId === null ? null : readWorkspace(workspaceId);
  const threads =
    workspace === null
      ? all
      : workspaceThreads(workspace, all, readProjects()).shown.map((thread) =>
          withWorkspacePin(workspace, thread),
        );
  const now = new Date().toISOString();
  const visible = new Set(
    filterVisibleThreadListThreads(threads, { delegatedUnderParent: readDelegatedUnderParent() }),
  );
  return groupPinOf(
    target,
    threads,
    (thread) =>
      visible.has(thread) &&
      thread.settledOverride !== "settled" &&
      !effectiveSnoozed(thread, { now }) &&
      isListedInSection(scopeThreadRef(thread.environmentId, thread.id)) !== true,
    readPinnedGroups(workspaceId),
  );
}

/** Whether a session counts as pinned in this window: by its group's pin, or by its own. */
export function readPinned(target: ScopedThreadRef, workspaceId: WorkspaceId | null): boolean {
  const groupPin = readGroupPin(target, workspaceId);
  if (groupPin) return groupPin.isPinned;
  return (
    (workspaceId === null
      ? readThreadShell(target)?.pinnedAt
      : readWorkspace(workspaceId)?.pins.get(scopedThreadKey(target))) != null
  );
}
