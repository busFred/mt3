import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects, subscribeProjects } from "../state/entities";
import { environmentThreadShells } from "../state/threads";
import {
  areWorkspacesLoaded,
  editWorkspace,
  readWorkspace,
  readWorkspaces,
  subscribeWorkspaces,
  workspacesHaveRoom,
} from "./data";
import { workspaceThreads } from "./members";
import type { Workspace, WorkspaceChange, WorkspaceId } from "./types";

/** Where a workspace keeps the pin of a group: with the sessions' pins, where older apps skip it. */
export const groupPinKey = (groupId: string) =>
  scopedThreadKey({
    environmentId: EnvironmentId.make("group"),
    threadId: ThreadId.make(groupId),
  });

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

/**
 * A group whose sessions are pinned here, and not yet the group: one was pinned before it was in the
 * group, or an older app pinned them. The entry outlives the sessions. Dated as their pins are, it
 * loses against an unpin of the group.
 */
export function groupPinsToAdd(
  workspace: Pick<Workspace, "pins">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<WorkspaceChange> {
  const pinned = threads
    .map((thread) => withWorkspacePin(workspace, thread))
    .filter(({ group, pinnedAt }) => group && pinnedAt != null);
  const first = new Map<string, EnvironmentThreadShell>();
  for (const thread of pinned) {
    const held = first.get(thread.group!.id);
    if (!held || (thread.pinOrderKey ?? "~") < (held.pinOrderKey ?? "~")) {
      first.set(thread.group!.id, thread);
    }
  }
  return [...first].flatMap(([groupId, { pinnedAt, pinOrderKey }]) =>
    workspace.pins.has(groupPinKey(groupId))
      ? []
      : [
          {
            kind: "pinThread" as const,
            threadKey: groupPinKey(groupId),
            orderKey: pinOrderKey ?? null,
            copiedFrom: pinnedAt!,
          },
        ],
  );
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

const COPY_DELAY_MS = 1_000;

/** Runs in the page of the main window for as long as it is open. */
export function startWorkspacePinCopy(): void {
  let timer: number | undefined;
  const copy = () => {
    timer = undefined;
    if (!areWorkspacesLoaded() || getClientSettings().layoutMode !== "vscode") return;
    const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
    const now = new Date().toISOString();
    for (const workspace of readWorkspaces()) {
      const changes = [
        ...pinsToCopy(workspace, threads, readProjects(), now),
        ...groupPinsToAdd(workspace, threads),
      ];
      if (changes.length > 0 && workspacesHaveRoom(changes.length)) {
        editWorkspace(workspace.id, ...changes);
      }
    }
  };
  const schedule = () => {
    timer ??= window.setTimeout(copy, COPY_DELAY_MS);
  };
  subscribeWorkspaces(schedule);
  subscribeProjects(schedule);
  appAtomRegistry.subscribe(environmentThreadShells.quietThreadShellsAtom, schedule);
  schedule();
}
