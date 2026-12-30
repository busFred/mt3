import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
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
import { workspaceThreads } from "./workspaces/members";
import { withWorkspacePin } from "./workspaces/pins";
import type { WorkspaceId } from "./workspaces/types";

type Thread = EnvironmentThreadShell;

export interface GroupPin {
  readonly group: ThreadGroup;
  /** The sessions its row lists, in their order. */
  readonly listed: readonly Thread[];
  /** Also the pinned ones that are put away: any of them would bring the group back to Pinned. */
  readonly pinned: readonly Thread[];
  readonly isPinned: boolean;
}

/** The group a session is pinned and unpinned with. Null for one that stands on its own. */
export function groupPinOf(
  target: ScopedThreadRef,
  threads: readonly Thread[],
  isListed: (thread: Thread) => boolean,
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
    isPinned: listed.some(({ pinnedAt }) => pinnedAt != null),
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
