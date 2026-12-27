import type { AnyRouter, NavigateOptions } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

import type { IssuesSearch } from "./components/issue/IssuesPage";
import type { PullRequestsSearch } from "./components/pullRequest/usePullRequestListView";
import { getClientSettings } from "./hooks/useSettings";

/** What each list shows: its filters, and the row whose details are open. */
interface ListTabSearches {
  readonly "pull-request-list": PullRequestsSearch;
  readonly "issue-list": IssuesSearch;
}
export type ListTabKind = keyof ListTabSearches;

/** Whose the tabs with every pull request and every issue are: no chat's, and no machine's. */
export const LIST_TABS_REF = scopeThreadRef(
  EnvironmentId.make("list-tabs"),
  ThreadId.make("list-tabs"),
);

export const isListTabs = (ref: ScopedThreadRef | null | undefined): boolean =>
  ref?.environmentId === LIST_TABS_REF.environmentId;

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
} as const;

/** Null until a tab is first opened in this run; then the page's saved filters are read. */
export const useListTabStore = create<{ [Kind in ListTabKind]: ListTabSearches[Kind] | null }>(
  () => ({ "pull-request-list": null, "issue-list": null }),
);

const namesRow = (search: Readonly<Record<string, unknown>>) =>
  search.number !== undefined || search.key !== undefined || search.selectedUrl !== undefined;

/**
 * What a link into a list changes in it. An open tab keeps its filters, and takes only the row the
 * link names.
 */
export function followListLink(
  kind: ListTabKind,
  search: Readonly<Record<string, unknown>>,
  isOpen: boolean,
): void {
  useListTabStore.setState((state) => {
    const current = state[kind];
    if (!isOpen || current === null) return { [kind]: search };
    if (!namesRow(search)) return state;
    const row = Object.fromEntries(
      Object.keys(NO_ROW[kind]).map((name) => [name, search[name]] as const),
    );
    return { [kind]: { ...current, ...row } };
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
