import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { pinOrderKeyBetween } from "@t3tools/client-runtime/state/thread-sort";
import { movedThreadCopyKeys } from "@t3tools/client-runtime/state/threads";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";

import { isListedInSection } from "./components/sidebar/listedInSection";
import { bySessionActivity } from "./components/sidebar/sessionShelves";
import { getClientSettings } from "./hooks/useSettings";
import {
  readDelegatedUnderParent,
  readProjects,
  readThreadShell,
  readVisibleThreadShells,
} from "./state/entities";
import { readWorkspace } from "./workspaces/data";
import { isOpenRow, workspaceThreads } from "./workspaces/members";
import { withWorkspacePin } from "./workspaces/pins";
import type { Workspace, WorkspaceId } from "./workspaces/types";

type Thread = EnvironmentThreadShell;

/** Where a workspace keeps the pin of a group: with the sessions' pins, which older apps then skip. */
export const groupPinKey = (groupId: string) =>
  scopedThreadKey({
    environmentId: EnvironmentId.make("group"),
    threadId: ThreadId.make(groupId),
  });

export interface PinnedGroup {
  /** Its one place in Pinned. */
  readonly orderKey: string | null;
  /** The session whose pin is the group's. Null where a workspace keeps the group's own. */
  readonly holder: Thread | null;
  /** Its pinned sessions, also the ones that are put away. */
  readonly pinned: readonly Thread[];
}

/**
 * The pinned groups of a window. The session that was pinned first holds the group's place, put away
 * or not. So one write moves the group, and a session that is pinned or comes back later does not.
 */
export function pinnedGroupsOf(
  threads: readonly Thread[],
  workspace: Pick<Workspace, "pins"> | null,
): ReadonlyMap<string, PinnedGroup> {
  const groups = new Map<string, PinnedGroup>();
  const moved = movedThreadCopyKeys(threads);
  const rank = (thread: Thread) =>
    `${thread.pinOrderKey == null ? 1 : 0} ${thread.pinnedAt} ${thread.pinOrderKey} ${thread.id}`;
  for (const thread of threads) {
    if (!thread.group || thread.pinnedAt == null || thread.archivedAt !== null) continue;
    if (moved.has(threadKey(scopeThreadRef(thread.environmentId, thread.id)))) continue;
    const { holder: held = null, pinned = [] } = groups.get(thread.group.id) ?? {};
    const holder = held !== null && rank(held) < rank(thread) ? held : thread;
    groups.set(thread.group.id, {
      orderKey: holder.pinOrderKey ?? null,
      holder,
      pinned: [...pinned, thread],
    });
  }
  for (const { group } of workspace === null ? [] : threads) {
    const pin = group && workspace?.pins.get(groupPinKey(group.id));
    if (pin) {
      const pinned = groups.get(group.id)?.pinned ?? [];
      groups.set(group.id, { orderKey: pin.orderKey, holder: null, pinned });
    }
  }
  return groups;
}

export type GroupChange = { readonly thread: Thread; readonly group: ThreadGroup | null };

const rightBehind = ({ orderKey }: PinnedGroup) => ({
  ...(orderKey !== null && { orderKey: pinOrderKeyBetween(orderKey, `${orderKey}b`) ?? orderKey }),
});

/**
 * The pins a change of groups needs, so that a pinned group stays pinned: one of the sessions that
 * are left takes the place of the last pinned one, and a session of a machine that holds no pin of
 * its new group yet brings one, as that machine knows nothing of the others.
 */
export function groupChangePins(changes: readonly GroupChange[], threads: readonly Thread[]) {
  const groups = pinnedGroupsOf(threads, null);
  const keyOf = ({ environmentId, id }: Thread) => `${environmentId}:${id}`;
  const moved = new Map(changes.map(({ thread, group }) => [keyOf(thread), group?.id]));
  const now = new Date().toISOString();
  const before = [...groups].flatMap(([groupId, pin]) => {
    const isLeft = (thread: Thread) =>
      !moved.has(keyOf(thread)) || moved.get(keyOf(thread)) === groupId;
    if (pin.pinned.some(isLeft)) return [];
    const [heir] = threads
      .filter((thread) => thread.group?.id === groupId && isLeft(thread) && isOpenRow(thread, now))
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
    return heir ? [{ thread: heir, ...rightBehind(pin) }] : [];
  });
  const after = changes.flatMap(({ thread, group }) => {
    const pin = group && groups.get(group.id);
    return !pin ||
      thread.pinnedAt != null ||
      !isOpenRow(thread, now) ||
      pin.pinned.some(({ environmentId }) => environmentId === thread.environmentId)
      ? []
      : [{ thread, ...rightBehind(pin) }];
  });
  return { before, after };
}

export interface GroupPin {
  readonly group: ThreadGroup;
  /** The sessions its row lists, in their order. */
  readonly listed: readonly Thread[];
  /** Also the pinned ones that are put away: any of them keeps the group in Pinned. */
  readonly pinned: readonly Thread[];
  readonly isPinned: boolean;
}

/** The group a session is pinned and unpinned with. Null for one that stands on its own. */
export function groupPinOf(
  target: ScopedThreadRef,
  threads: readonly Thread[],
  isListed: (thread: Thread) => boolean,
  workspace: Pick<Workspace, "pins"> | null = null,
): GroupPin | null {
  const targetKey = scopedThreadKey(target);
  const thread = threads.find(
    ({ environmentId, id }) => scopedThreadKey(scopeThreadRef(environmentId, id)) === targetKey,
  );
  const group = thread?.group;
  if (!group || !isListed(thread)) return null;
  const members = threads.filter((other) => other.group?.id === group.id);
  const listed = bySessionActivity(members.filter(isListed));
  return {
    group,
    listed,
    pinned: members.filter(({ archivedAt, pinnedAt }) => archivedAt === null && pinnedAt != null),
    isPinned: pinnedGroupsOf(members, workspace).has(group.id),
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
    workspace,
  );
}

/** Whether a session counts as pinned in this window: by its own pin, or by one of its group. */
export function readPinned(target: ScopedThreadRef, workspaceId: WorkspaceId | null): boolean {
  const groupPin = readGroupPin(target, workspaceId);
  if (groupPin) return groupPin.isPinned;
  return (
    (workspaceId === null
      ? readThreadShell(target)?.pinnedAt
      : readWorkspace(workspaceId)?.pins.get(scopedThreadKey(target))) != null
  );
}
