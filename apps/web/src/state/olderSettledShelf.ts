import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isListedSettledThread,
  settledShelfFrontier,
  sortOlderSettledScopes,
  unloadedOlderSettledCount,
  wantedOlderSettledPages,
  type OlderSettledScope,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { olderSettledThreads, threadFamilies } from "./threads";

type Pages = ReadonlyMap<EnvironmentId, number>;
const NO_PAGES: Pages = new Map();
const NO_REQUESTS: ReadonlyMap<string, { readonly scopeKey: string; readonly pages: Pages }> =
  new Map();

/**
 * The Settled shelf for one scope when shells leave older settled threads out: which rows it may
 * list, how many threads it holds in all, and the pages read below each environment's cut, whose
 * rows merge into the thread list. `useOlderSettledShelfGrowth` reads the next pages.
 */
export function useOlderSettledShelf(input: {
  readonly scopes: ReadonlyArray<OlderSettledScope>;
  /** A collapsed shelf mounts no pages, so a reconnect reads none; expanding restores them. */
  readonly expanded: boolean;
  /** Rows the shelf shows; pages are read until it lists that many. */
  readonly visibleCount: number;
}) {
  const scopes = sortOlderSettledScopes(input.scopes);
  const scopeKey = JSON.stringify(scopes);
  const [requested, setRequested] = useState({ scopeKey, pages: NO_PAGES });
  const pages = requested.scopeKey === scopeKey && input.expanded ? requested.pages : NO_PAGES;
  const shelfScopes = scopes.map((scope) => ({
    scope,
    pages: pages.get(scope.environmentId) ?? 0,
  }));
  const shelfKey = JSON.stringify(shelfScopes);
  const shelf = useAtomValue(olderSettledThreads.shelfAtom(shelfScopes));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the requested older settled pages into the thread family registry while shown
  useEffect(() => {
    const releases = (JSON.parse(shelfKey) as typeof shelfScopes).flatMap(({ scope, pages }) =>
      pages === 0
        ? []
        : [
            threadFamilies.mountRows(
              appAtomRegistry,
              scope.environmentId,
              olderSettledThreads.rowsKey(scope, pages),
              olderSettledThreads.pageRowsAtom(scope, pages),
            ),
          ],
    );
    return () => {
      for (const release of releases) release();
    };
  }, [shelfKey]);

  const olderOf = (environmentId: EnvironmentId) => shelf.get(environmentId)?.older ?? null;
  const pagesOf = (environmentId: EnvironmentId) => shelf.get(environmentId)?.pages;
  const frontier = settledShelfFrontier([...shelf.values()]);
  const loaded = shelfScopes.filter(({ pages }) => pages > 0);
  return {
    environments: shelf,
    visibleCount: input.expanded ? input.visibleCount : 0,
    pages,
    grow: (next: ReadonlyMap<EnvironmentId, number>) => setRequested({ scopeKey, pages: next }),
    isListed: (thread: EnvironmentThreadShell) => isListedSettledThread(thread.source, frontier),
    /** Older settled threads in scope that are not local; add it to the local Settled rows. */
    unloadedCount: (threads: ReadonlyArray<EnvironmentThreadShell>) =>
      unloadedOlderSettledCount({ olderSettled: olderOf, scopes, threads }),
    loading: loaded.some(({ scope }) => pagesOf(scope.environmentId)?.status === "pending"),
    failed: loaded.some(({ scope }) => pagesOf(scope.environmentId)?.status === "failed"),
    retry: () => {
      for (const { scope, pages } of loaded) {
        olderSettledThreads.retryPages(appAtomRegistry, scope, pages);
      }
    },
  };
}

/**
 * Reads the next pages while the shelf lists fewer rows than it shows. Returns whether a failed page
 * leaves it short, so only Retry can show more; other environments' loaded rows still reveal.
 */
export function useOlderSettledShelfGrowth(
  shelf: ReturnType<typeof useOlderSettledShelf>,
  listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>,
): boolean {
  const wanted = wantedOlderSettledPages({
    requested: shelf.pages,
    environments: shelf.environments,
    listedCount: listedSettledThreads.length,
    visibleCount: shelf.visibleCount,
  });
  const { grow, pages } = shelf;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests more older settled pages when the listed threads cannot fill the visible count
  useEffect(() => {
    if (wanted !== pages) grow(wanted);
  }, [wanted, pages, grow]);
  return shelf.failed && listedSettledThreads.length < shelf.visibleCount;
}

type ShelfScopes = ReadonlyArray<{ readonly scope: OlderSettledScope; readonly pages: number }>;

const shelvesAtom = Atom.family((key: string) => {
  const shelves = JSON.parse(key) as ReadonlyArray<readonly [string, ShelfScopes]>;
  return Atom.make(
    (get) =>
      new Map(
        shelves.map(([id, scopes]) => [id, get(olderSettledThreads.shelfAtom(scopes))] as const),
      ),
  );
});

/** The cut and the count of older settled threads per project, for each environment. */
export const useOlderSettledCounts = (environmentIds: ReadonlyArray<EnvironmentId>) =>
  useAtomValue(
    olderSettledThreads.shelfAtom(
      sortOlderSettledScopes(
        environmentIds.map((environmentId) => ({ environmentId, projectIds: null })),
      ).map((scope) => ({ scope, pages: 0 })),
    ),
  );

/**
 * As `useOlderSettledShelf` with its growth, for several open shelves of their own scope. A shelf
 * that is left out mounts no pages; with it back they are read again.
 */
export function useOlderSettledShelves(
  shelves: ReadonlyArray<{
    readonly id: string;
    readonly scopes: ReadonlyArray<OlderSettledScope>;
    readonly visibleCount: number;
    /** The local settled threads in its scope. */
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  }>,
) {
  const [requested, setRequested] = useState(NO_REQUESTS);
  const asked = shelves.map((shelf) => {
    const scopes = sortOlderSettledScopes(shelf.scopes);
    const scopeKey = JSON.stringify(scopes);
    const request = requested.get(shelf.id);
    const pages = request?.scopeKey === scopeKey ? request.pages : NO_PAGES;
    return {
      ...shelf,
      scopeKey,
      pages,
      scopes: scopes.map((scope) => ({ scope, pages: pages.get(scope.environmentId) ?? 0 })),
    };
  });
  const shelvesKey = JSON.stringify(asked.map(({ id, scopes }) => [id, scopes]));
  const environmentsById = useAtomValue(shelvesAtom(shelvesKey));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the requested older settled pages into the thread family registry while shown
  useEffect(() => {
    const releases = (JSON.parse(shelvesKey) as ReadonlyArray<readonly [string, ShelfScopes]>)
      .flatMap(([, scopes]) => scopes)
      .filter(({ pages }) => pages > 0)
      .map(({ scope, pages }) =>
        threadFamilies.mountRows(
          appAtomRegistry,
          scope.environmentId,
          olderSettledThreads.rowsKey(scope, pages),
          olderSettledThreads.pageRowsAtom(scope, pages),
        ),
      );
    return () => {
      for (const release of releases) release();
    };
  }, [shelvesKey]);

  const wanted: Array<readonly [string, { readonly scopeKey: string; readonly pages: Pages }]> = [];
  const read = new Map(
    asked.map(({ id, scopeKey, scopes, pages, visibleCount, threads }) => {
      const environments = environmentsById.get(id) ?? new Map();
      const frontier = settledShelfFrontier([...environments.values()]);
      const listed = threads.filter((thread) => isListedSettledThread(thread.source, frontier));
      const next = wantedOlderSettledPages({
        requested: pages,
        environments,
        listedCount: listed.length,
        visibleCount,
      });
      if (next !== pages) wanted.push([id, { scopeKey, pages: next }]);
      const loaded = scopes.filter((scope) => scope.pages > 0);
      const has = (status: "pending" | "failed") =>
        loaded.some(({ scope }) => environments.get(scope.environmentId)?.pages.status === status);
      return [
        id,
        {
          listed,
          loading: has("pending"),
          failed: has("failed") && listed.length < visibleCount,
          retry: () => {
            for (const { scope, pages } of loaded)
              olderSettledThreads.retryPages(appAtomRegistry, scope, pages);
          },
        },
      ] as const;
    }),
  );
  // Settles by itself: a requested page is pending, and a pending shelf wants no other.
  if (wanted.length > 0) setRequested(new Map([...requested, ...wanted]));
  return read;
}

/**
 * Threads of these projects that this client does not hold (older settled threads), for counts
 * shown outside the shelf, such as a removal confirm.
 */
export function readUnloadedThreadCount(
  members: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly id: ProjectId }>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): number {
  return unloadedOlderSettledCount({
    olderSettled: (environmentId) =>
      appAtomRegistry.get(olderSettledThreads.olderSettledAtom(environmentId)),
    scopes: [...new Set(members.map((member) => member.environmentId))].map((environmentId) => ({
      environmentId,
      projectIds: members.flatMap((member) =>
        member.environmentId === environmentId ? [member.id] : [],
      ),
    })),
    threads: threads.filter((thread) =>
      members.some(
        (member) => member.environmentId === thread.environmentId && member.id === thread.projectId,
      ),
    ),
  });
}
