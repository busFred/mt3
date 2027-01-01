import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import { sortPinnedThreadsByOrderKey } from "@t3tools/client-runtime/state/thread-sort";
import { areGroupPinsTakenOver, MAIN_WINDOW, takeOverGroupPins } from "@t3tools/shared/groupPins";
import { withoutOwnWord } from "@t3tools/shared/everywhereMachines";
import { mergeEverywhere } from "@t3tools/shared/everywhereSettings";
import * as Atom from "effect/reactivity/Atom";

import { placeThreadsInSections } from "../components/sidebar/threadSections.logic";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readDelegatedUnderParent, readProjects, subscribeProjects } from "../state/entities";
import {
  everywhereEntriesAtom,
  everywhereLoadedAtom,
} from "../settingsWindow/everywhere/copyAtoms";
import { mayBeOwnMachine } from "../state/ownMachines";
import { serverEnvironment } from "../state/server";
import { liveShellEnvironmentIdsAtom } from "../state/shell";
import { environmentThreadShells, threadFamilies } from "../state/threads";
import {
  areWorkspacesLoaded,
  changePinEntries,
  editWorkspace,
  readWorkspace,
  readWorkspaces,
  subscribeWorkspaces,
  workspacesHaveRoom,
} from "./data";
import { workspaceThreads } from "./members";
import type { Workspace, WorkspaceChange, WorkspaceId } from "./types";

const shown = new WeakMap<EnvironmentThreadShell, EnvironmentThreadShell>();

/** The thread with this workspace's pin in place of the main window's. */
export function withWorkspacePin(
  workspace: Pick<Workspace, "pins">,
  thread: EnvironmentThreadShell,
): EnvironmentThreadShell {
  const pin =
    workspace.pins.get(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))) ?? null;
  if (pin === null && thread.pinnedAt == null) return thread;
  // The same object as long as nothing changed, so a list row does not render again.
  const last = shown.get(thread);
  const pinnedAt = pin?.pinnedAt ?? null;
  const pinOrderKey = pin?.orderKey ?? null;
  if (last?.pinnedAt === pinnedAt && last.pinOrderKey === pinOrderKey) return last;
  const next = { ...thread, pinnedAt, pinOrderKey };
  shown.set(thread, next);
  return next;
}

/** The threads of the main window, or of a workspace with the pins they have there. */
export const threadsOfWindow = (
  workspace: Workspace | null,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> =>
  workspace === null
    ? threads
    : workspaceThreads(workspace, threads, readProjects()).shown.map((thread) =>
        withWorkspacePin(workspace, thread),
      );

/** Whether the main window's pin is one the workspace would get a copy of. Unread, it may be. */
export const isCopiedPin = (
  { copiesPinsBefore }: Pick<Workspace, "copiesPinsBefore">,
  thread: Pick<EnvironmentThreadShell, "pinnedAt"> | null,
): boolean =>
  typeof copiesPinsBefore === "string" &&
  (thread === null || (thread.pinnedAt != null && thread.pinnedAt < copiesPinsBefore));

/**
 * What a workspace from before workspaces had pins still has to take over: every pin of that time
 * on a session it holds, once. A machine that is off now has its turn when it is back.
 */
export function pinsToCopy(
  workspace: Workspace,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
  now: string,
): ReadonlyArray<WorkspaceChange> {
  if (workspace.copiesPinsBefore === null) return [];
  const copiesPinsBefore = workspace.copiesPinsBefore ?? now;
  const isDue = (thread: EnvironmentThreadShell) =>
    isCopiedPin({ copiesPinsBefore }, thread) &&
    !workspace.pins.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
  return [
    ...(workspace.copiesPinsBefore === undefined
      ? [{ kind: "copiesPinsBefore" as const, time: copiesPinsBefore }]
      : []),
    ...(threads.some(isDue)
      ? workspaceThreads(workspace, threads, projects)
          .shown.filter(isDue)
          .map((thread) => ({
            kind: "pinThread" as const,
            threadKey: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
            orderKey: thread.pinOrderKey ?? null,
            ...(thread.pinnedAt != null && { copiedFrom: thread.pinnedAt }),
          }))
      : []),
  ];
}

/** A session that is no longer in a workspace is not pinned there: the pin would keep it open. */
export function pinsToDrop(
  before: Workspace,
  after: Workspace,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
): ReadonlyArray<WorkspaceChange> {
  const held = (workspace: Workspace) => {
    const { shown, hidden } = workspaceThreads(workspace, threads, projects);
    return new Map(
      [...shown, ...hidden].map((thread) => [
        scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
        thread,
      ]),
    );
  };
  if (![...after.pins.values()].some((pin) => pin !== null)) return [];
  const stays = held(after);
  // One on a machine that is off is known only when it was in the workspace by itself.
  const unread = [...before.threads]
    .filter((threadKey) => !after.threads.has(threadKey))
    .map((threadKey) => [threadKey, null] as const);
  return [...new Map([...unread, ...held(before)])].flatMap(([threadKey, thread]) =>
    after.pins.get(threadKey) == null || stays.has(threadKey)
      ? []
      : [{ kind: "unpinThread" as const, threadKey, keepsNote: isCopiedPin(after, thread) }],
  );
}

/** `editWorkspace` for changes that can take sessions out of the workspace. */
export function editWorkspaceMembers(
  id: WorkspaceId,
  ...changes: ReadonlyArray<WorkspaceChange>
): void {
  const before = readWorkspace(id);
  editWorkspace(id, ...changes);
  const after = readWorkspace(id);
  if (before === null || after === null) return;
  const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
  const unpins = pinsToDrop(before, after, threads, readProjects());
  if (unpins.length > 0) editWorkspace(id, ...unpins);
}

/** The machines whose groups still have no pins of their own; see `takeOverGroupPins`. */
const dueMachinesAtom = Atom.make((get) => {
  if (!get(everywhereLoadedAtom)) return "";
  const entries = get(everywhereEntriesAtom);
  return [...get(liveShellEnvironmentIdsAtom)]
    .filter((environmentId) => {
      if (areGroupPinsTakenOver(entries, environmentId)) return false;
      const settings = get(serverEnvironment.configValueAtom(environmentId))?.settings;
      // The lists leave a group out while its machine has groups off.
      if (settings?.threadGroupsEnabled !== true) return false;
      // Its entries can hold a workspace that is new here, or say that another computer did it.
      const held = withoutOwnWord(settings.everywhere, environmentId);
      return (
        (!mayBeOwnMachine(environmentId, get) ||
          mergeEverywhere(entries, held, Date.now()) === entries) &&
        get(threadFamilies.snapshotAtom(environmentId)) !== null
      );
    })
    .join("\n");
}).pipe(Atom.withLabel("web-machines-without-group-pins"));

/**
 * What each window lists in Pinned by the sessions' pins, as it did before groups had their own, and
 * then the groups that come back there when they wake: those with no session awake.
 */
function pinnedBySessions() {
  const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
  const delegatedUnderParent = readDelegatedUnderParent();
  const now = new Date().toISOString();
  return new Map(
    [null, ...readWorkspaces()].map((workspace) => {
      const { threads: listed } = placeThreadsInSections({
        threads: threadsOfWindow(workspace, threads),
        delegatedUnderParent,
        scopedProjectKeys: null,
        allMachinesLoaded: true,
        clockKey: 0,
      });
      const { pinnedThreads, activeThreads, snoozedThreads } = partitionThreadList({
        threads: listed,
        now,
        delegatedUnderParent,
      });
      const awake = new Set([...pinnedThreads, ...activeThreads].map(({ group }) => group?.id));
      const asleep = snoozedThreads.filter(
        ({ group, pinnedAt }) => group && pinnedAt != null && !awake.has(group.id),
      );
      return [
        workspace?.id ?? MAIN_WINDOW,
        [...pinnedThreads, ...sortPinnedThreadsByOrderKey(asleep)],
      ] as const;
    }),
  );
}

const COPY_DELAY_MS = 1_000;

/** Runs in the page of the main window for as long as it is open. */
export function startWorkspacePinCopy(): void {
  let timer: number | undefined;
  const copy = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (!areWorkspacesLoaded() || getClientSettings().layoutMode !== "vscode") return;
    const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
    const now = new Date().toISOString();
    for (const workspace of readWorkspaces()) {
      const changes = pinsToCopy(workspace, threads, readProjects(), now);
      if (changes.length > 0 && workspacesHaveRoom(changes.length)) {
        editWorkspace(workspace.id, ...changes);
      }
    }
    const due = appAtomRegistry.get(dueMachinesAtom);
    if (due === "") return;
    const windows = pinnedBySessions();
    changePinEntries((entries) => takeOverGroupPins(entries, due.split("\n"), windows), {
      quiet: true,
    });
  };
  const schedule = () => {
    timer ??= window.setTimeout(copy, COPY_DELAY_MS);
  };
  subscribeWorkspaces(schedule);
  subscribeProjects(schedule);
  subscribeClientSettings(schedule);
  appAtomRegistry.subscribe(environmentThreadShells.quietThreadShellsAtom, schedule);
  // Not within the update that brought the machine: its sessions may still be the ones from before.
  appAtomRegistry.subscribe(dueMachinesAtom, () => queueMicrotask(copy), { immediate: true });
  schedule();
}
