import type { AnyRouter, NavigateOptions } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import type { IssuesSearch } from "./components/issue/IssuesPage";
import type { ScheduledTasksSearch } from "./components/scheduledTasks/scheduledTasks.logic";
import type { PullRequestsSearch } from "./components/pullRequest/usePullRequestListView";
import { getClientSettings } from "./hooks/useSettings";
import { isMachineTerminals } from "./machineTerminals";

/** What each list shows: its filters, and the row whose details are open. */
interface ListTabSearches {
  readonly "pull-request-list": PullRequestsSearch;
  readonly "issue-list": IssuesSearch;
  readonly "scheduled-task-list": ScheduledTasksSearch;
}
export type ListTabKind = keyof ListTabSearches;

const LIST_TABS = EnvironmentId.make("list-tabs");

/**
 * Whose the tabs with every pull request, every issue and every scheduled task are, and with the
 * Status page of a group: no chat's, and no machine's. The main
 * window and each workspace have their own, so opening one never takes it from another window.
 */
export const listTabsRef = (workspaceId: string | null): ScopedThreadRef =>
  scopeThreadRef(
    LIST_TABS,
    ThreadId.make(workspaceId === null ? "list-tabs" : `list-tabs:${workspaceId}`),
  );

export const isListTabs = (ref: ScopedThreadRef | null | undefined): boolean =>
  ref?.environmentId === LIST_TABS;

/** Whether a tool with this ref belongs to no thread. */
export const hasNoThread = (ref: ScopedThreadRef | null | undefined): boolean =>
  isMachineTerminals(ref) || isListTabs(ref);

const PATHS = {
  "/pull-requests": "pull-request-list",
  "/issues": "issue-list",
} as const satisfies Record<string, ListTabKind>;

const NO_ROW = {
  "pull-request-list": {
    selectedUrl: undefined,
    repository: undefined,
    number: undefined,
    selectedProjectId: undefined,
    selectedHost: undefined,
    selectedEnvironmentId: undefined,
  },
  "issue-list": {
    selectedEnvironmentId: undefined,
    selectedProjectId: undefined,
    selectedHost: undefined,
    tracker: undefined,
    scope: undefined,
    key: undefined,
  },
  "scheduled-task-list": {},
} as const;

type SearchesOfTabs = Partial<ListTabSearches>;

/** By whose tabs they are. Empty until one is opened in this run; then its saved filters are read. */
export const useListTabStore = create<Readonly<Record<string, SearchesOfTabs>>>(() => ({}));

export const listTabSearch = <Kind extends ListTabKind>(
  state: Readonly<Record<string, SearchesOfTabs>>,
  { threadId }: ScopedThreadRef,
  kind: Kind,
): ListTabSearches[Kind] | undefined => state[threadId]?.[kind];

export function setListTabSearch<Kind extends ListTabKind>(
  { threadId }: ScopedThreadRef,
  kind: Kind,
  update: (search: ListTabSearches[Kind] | undefined) => ListTabSearches[Kind],
): void {
  useListTabStore.setState((state) => ({
    [threadId]: { ...state[threadId], [kind]: update(state[threadId]?.[kind]) },
  }));
}

const namesRow = (search: Readonly<Record<string, unknown>>) =>
  search.number !== undefined || search.key !== undefined || search.selectedUrl !== undefined;

/**
 * What a link into a list changes in it. An open tab keeps its filters, and takes only the row the
 * link names.
 */
export function followListLink(
  ref: ScopedThreadRef,
  kind: ListTabKind,
  search: Readonly<Record<string, unknown>>,
  isOpen: boolean,
): void {
  setListTabSearch(ref, kind, (current) => {
    if (!isOpen || current === undefined) return search as unknown as ListTabSearches[ListTabKind];
    if (!namesRow(search)) return current;
    const row = Object.fromEntries(
      Object.keys(NO_ROW[kind]).map((name) => [name, search[name]] as const),
    );
    return { ...current, ...row };
  });
}

export interface ListLink {
  readonly kind: ListTabKind;
  readonly search: Readonly<Record<string, unknown>>;
}

/** The list a navigation leads to while lists are tabs, otherwise null. */
export function listLinkOf(router: AnyRouter, options: NavigateOptions): ListLink | null {
  const path = options.href?.split(/[?#]/)[0] ?? options.to;
  const kind = typeof path === "string" && path in PATHS ? PATHS[path as keyof typeof PATHS] : null;
  if (kind === null || getClientSettings().layoutMode !== "vscode") return null;
  if (options.href === undefined) {
    return { kind, search: router.buildLocation(options as never).search };
  }
  const { href } = options;
  return { kind, search: router.options.parseSearch?.(href.slice(path!.length)) ?? {} };
}
