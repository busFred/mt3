import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadGroups } from "@t3tools/client-runtime/state/thread-groups";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { newestGroupPin, nextGroupPin } from "@t3tools/shared/pinOrderKey";

import { isListedInSection } from "./components/sidebar/listedInSection";
import { bySessionActivity } from "./components/sidebar/sessionShelves";
import { getClientSettings } from "./hooks/useSettings";
import { randomUUID } from "./lib/utils";
import {
  readDelegatedUnderParent,
  readProjects,
  readThreadShell,
  readVisibleThreadShells,
} from "./state/entities";
import { readWorkspace } from "./workspaces/data";
import { workspaceThreads } from "./workspaces/members";
import { groupPinKey, withWorkspacePin } from "./workspaces/pins";
import type { Workspace, WorkspaceId } from "./workspaces/types";

type Thread = EnvironmentThreadShell;

const smallestPinKey = (threads: readonly Thread[]) =>
  threads
    .flatMap(({ archivedAt, pinnedAt, pinOrderKey }) =>
      archivedAt === null && pinnedAt != null ? (pinOrderKey ?? []) : [],
    )
    .toSorted()[0] ?? null;

/**
 * The pinned groups of a window, each with the key it stands at: what the group's own record says, or
 * the workspace's. Only a group without one, as on an older server, goes by the pins of its sessions.
 */
export function pinnedGroupsOf(
  threads: readonly Thread[],
  workspace: Pick<Workspace, "pins"> | null,
): ReadonlyMap<string, string | null> {
  const pinned = new Map<string, string | null>();
  for (const [id, members] of threadGroups(threads)) {
    const own =
      workspace === null
        ? newestGroupPin(members.map(({ group }) => group))
        : workspace.pins.get(groupPinKey(id));
    if (own) {
      if (workspace !== null || own.orderKey !== null) pinned.set(id, own.orderKey);
    } else if (
      members.some(({ archivedAt, pinnedAt }) => archivedAt === null && pinnedAt != null)
    ) {
      pinned.set(id, smallestPinKey(members));
    }
  }
  return pinned;
}

/** The group as its sessions get it to be pinned there, or not with null. */
export function withGroupPin(
  group: ThreadGroup,
  orderKey: string | null,
  threads: readonly Thread[],
): ThreadGroup {
  const newest = newestGroupPin(
    threads.map((thread) => (thread.group?.id === group.id ? thread.group : null)),
  );
  return { ...group, pin: nextGroupPin(newest, { orderKey, now: Date.now(), by: randomUUID() }) };
}

/**
 * The group as a session gets it that joins: with its pin, which the session's machine may not know.
 * A new group starts where the first of its sessions is pinned.
 */
export function groupToJoin(
  group: ThreadGroup,
  joining: readonly Thread[],
  threads: readonly Thread[],
): ThreadGroup {
  const members = threads.filter((thread) => thread.group?.id === group.id);
  const pin = newestGroupPin([group, ...members.map((member) => member.group)]);
  if (pin) return { ...group, pin };
  const orderKey = members.length === 0 ? smallestPinKey(joining) : null;
  return orderKey === null ? group : withGroupPin(group, orderKey, []);
}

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
