import {
  resolveOlderSettledScopes,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useArchivedThreadCounts } from "../../lib/archivedThreadsState";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useOlderSettledCounts, useOlderSettledShelves } from "../../state/olderSettledShelf";
import { countPutAway, projectKeysOf, sumPutAway } from "./projectShelves.logic";
import { bySessionActivity, sessionShelfNames, type SessionShelf } from "./sessionShelves";

const NO_SHELVES: readonly ProjectShelf[] = [];
const NO_ENVIRONMENTS: readonly EnvironmentId[] = [];
const NO_THREADS: readonly EnvironmentThreadShell[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const NO_LIMITS: ReadonlyMap<string, number> = new Map();
const OpenShelves = Schema.Array(Schema.String);
const MAX_OPEN_SHELVES = 200;

/** A line at the end of a project, with the sessions it lists while it is open. */
export interface ProjectShelf {
  readonly shelf: SessionShelf;
  readonly rowId: string;
  readonly count: number;
  readonly expanded: boolean;
  /** The archive loads its own. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly more: {
    readonly count: number;
    readonly loading: boolean;
    readonly failed: boolean;
    readonly show: () => void;
  } | null;
}

const rowIdOf = (shelf: SessionShelf, projectKey: string) => `project-shelf:${shelf}:${projectKey}`;

/** What every project has put away, while the list shows it inside the projects. */
export function usePutAwayCounts(input: {
  readonly enabled: boolean;
  /** The environments whose shell counts older settled threads, and the connected ones. */
  readonly environmentIds: readonly EnvironmentId[];
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly snoozedThreads: readonly EnvironmentThreadShell[];
  readonly settledThreads: readonly EnvironmentThreadShell[];
  readonly heldThreads: readonly EnvironmentThreadShell[];
}) {
  const { enabled, scopedProjectKeys } = input;
  const older = useOlderSettledCounts(enabled ? input.environmentIds : NO_ENVIRONMENTS);
  const archived = useArchivedThreadCounts(
    enabled ? input.connectedEnvironmentIds : NO_ENVIRONMENTS,
  );
  const counts = countPutAway({
    snoozed: enabled ? input.snoozedThreads : NO_THREADS,
    settled: enabled ? input.settledThreads : NO_THREADS,
    held: enabled ? input.heldThreads : NO_THREADS,
    older,
    archived,
    inScope: (key) => scopedProjectKeys === null || scopedProjectKeys.has(key),
  });
  return {
    of: (group: SidebarProjectSnapshot) => sumPutAway(counts, projectKeysOf(group)),
    /** The projects with something put away that none of these groups holds, and what it is. */
    outside: (groups: readonly SidebarProjectSnapshot[]) => {
      const inside = new Set(groups.flatMap(projectKeysOf));
      const keys = new Set([...counts.keys()].filter((key) => !inside.has(key)));
      return { keys, counts: sumPutAway(counts, keys) };
    },
  };
}

/** The lines Snoozed, Settled and Archive at the end of each open project. */
export function useProjectShelves(input: {
  readonly enabled: boolean;
  readonly folders: readonly {
    readonly group: SidebarProjectSnapshot;
    readonly collapsed: boolean;
  }[];
  readonly hidden: readonly SessionShelf[];
  readonly countsOf: ReturnType<typeof usePutAwayCounts>["of"];
  readonly snoozedThreads: readonly EnvironmentThreadShell[];
  readonly settledThreads: readonly EnvironmentThreadShell[];
}) {
  const [open, setOpen] = useLocalStorage("t3code:sidebar:open-project-shelves", [], OpenShelves);
  // Not kept: a list that starts with an open archive would load all of it.
  const [openArchives, setOpenArchives] = useState(NO_KEYS);
  const [limits, setLimits] = useState(NO_LIMITS);
  const lines = !input.enabled
    ? []
    : input.folders.flatMap(({ group, collapsed }) => {
        if (collapsed) return [];
        const counts = input.countsOf(group);
        const members = new Set(projectKeysOf(group));
        return sessionShelfNames.flatMap((shelf) => {
          if (counts[shelf] === 0 || input.hidden.includes(shelf)) return [];
          const rowId = rowIdOf(shelf, group.projectKey);
          const expanded = shelf === "archive" ? openArchives.has(rowId) : open.includes(rowId);
          const threads = !expanded
            ? NO_THREADS
            : shelf === "archive"
              ? NO_THREADS
              : (shelf === "snoozed" ? input.snoozedThreads : input.settledThreads).filter(
                  (thread) => members.has(`${thread.environmentId}:${thread.projectId}`),
                );
          return [{ shelf, group, rowId, expanded, threads, count: counts[shelf] }];
        });
      });
  const limitOf = (rowId: string) => limits.get(rowId) ?? THREAD_LIST_SETTLED_INITIAL_COUNT;
  const older = useOlderSettledShelves(
    lines
      .filter(({ shelf, expanded }) => shelf === "settled" && expanded)
      .map(({ rowId, group, threads }) => ({
        id: rowId,
        scopes: resolveOlderSettledScopes({
          environmentIds: [...new Set(group.memberProjectRefs.map((ref) => ref.environmentId))],
          projectRefs: group.memberProjectRefs,
        }),
        visibleCount: limitOf(rowId),
        threads,
      })),
  );
  const shelvesByProject = new Map<string, ProjectShelf[]>();
  for (const { shelf, group, rowId, expanded, threads, count } of lines) {
    const pages = older.get(rowId);
    const shown = bySessionActivity(pages?.listed ?? threads).slice(
      0,
      pages ? limitOf(rowId) : undefined,
    );
    const rest = count - shown.length;
    const list = shelvesByProject.get(group.projectKey) ?? [];
    list.push({
      shelf,
      rowId,
      count,
      expanded,
      threads: adjacentGroupMembers(shown),
      more:
        pages && rest > 0
          ? {
              count: Math.min(rest, THREAD_LIST_SETTLED_PAGE_COUNT),
              loading: pages.loading,
              failed: pages.failed,
              show: () => {
                if (pages.loading) return;
                pages.retry();
                // A failed page was already counted when it was first asked for.
                if (!pages.failed)
                  setLimits((current) =>
                    new Map(current).set(
                      rowId,
                      (current.get(rowId) ?? THREAD_LIST_SETTLED_INITIAL_COUNT) +
                        THREAD_LIST_SETTLED_PAGE_COUNT,
                    ),
                  );
              },
            }
          : null,
    });
    shelvesByProject.set(group.projectKey, list);
  }
  return {
    shelvesOf: (group: SidebarProjectSnapshot) =>
      shelvesByProject.get(group.projectKey) ?? NO_SHELVES,
    toggle: ({ shelf, rowId }: Pick<ProjectShelf, "shelf" | "rowId">) => {
      if (shelf === "archive")
        setOpenArchives((current) => {
          const next = new Set(current);
          if (!next.delete(rowId)) next.add(rowId);
          return next;
        });
      else
        setOpen((current) =>
          current.includes(rowId)
            ? current.filter((id) => id !== rowId)
            : [...current, rowId].slice(-MAX_OPEN_SHELVES),
        );
    },
    closeAll: () => {
      setOpen([]);
      setOpenArchives(NO_KEYS);
    },
  };
}
