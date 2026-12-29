import { useAtomValue } from "@effect/atom-react";
import {
  presentThreadShell,
  scopeProject,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  type ArchivedSnapshotEntry,
  createArchivedThreadSnapshotsAtomFamily,
  makeArchivedThreadsEnvironmentKey,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { orchestrationEnvironment } from "../state/orchestration";
import { serverEnvironment } from "../state/server";
import { environmentThreadShells } from "../state/threads";
import { appAtomRegistry } from "../rpc/atomRegistry";

function archivedSnapshotAtom(environmentId: EnvironmentId) {
  return orchestrationEnvironment.archivedShellSnapshot({
    environmentId,
    input: {},
  });
}

function archivedCountsAtom(environmentId: EnvironmentId) {
  return orchestrationEnvironment.archivedShellSnapshot({
    environmentId,
    input: { countsOnly: true },
  });
}

const archivedProjectCountsAtom = Atom.family((environmentKey: string) =>
  Atom.make((get): ReadonlyMap<string, number> => {
    const counts = new Map<string, number>();
    for (const environmentId of JSON.parse(environmentKey) as readonly EnvironmentId[]) {
      const read = AsyncResult.getOrElse(get(archivedCountsAtom(environmentId)), () => null);
      const entries =
        read?.counts ?? read?.threads.map(({ projectId }) => ({ projectId, count: 1 })) ?? [];
      for (const { projectId, count } of entries) {
        const key = `${environmentId}:${projectId}`;
        counts.set(key, (counts.get(key) ?? 0) + count);
      }
    }
    return counts;
  }).pipe(Atom.withLabel(`web:archived-thread-counts:${environmentKey}`)),
);

/** How many archived threads each project has, by `environment:project`, without loading them. */
export const useArchivedThreadCounts = (environmentIds: ReadonlyArray<EnvironmentId>) =>
  useAtomValue(archivedProjectCountsAtom(JSON.stringify([...environmentIds].sort())));

const archivedSnapshotsAtom = createArchivedThreadSnapshotsAtomFamily({
  getSnapshotAtom: archivedSnapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  hiddenThreadKeysAtom: environmentThreadShells.hiddenThreadKeysAtom,
  liveThreadRefsAtom: environmentThreadShells.threadRefsAtom,
  anyEnvironmentHidingAtom: environmentThreadShells.anyEnvironmentHidingAtom,
  labelPrefix: "web:archived-thread-snapshots",
});

export function refreshArchivedThreadsForEnvironment(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(archivedSnapshotAtom(environmentId));
  appAtomRegistry.refresh(archivedCountsAtom(environmentId));
}

function readArchivedSnapshot(environmentId: EnvironmentId) {
  return AsyncResult.getOrElse(
    appAtomRegistry.get(archivedSnapshotAtom(environmentId)),
    () => null,
  );
}

export function readArchivedThreadShell(target: ScopedThreadRef): EnvironmentThreadShell | null {
  const snapshot = readArchivedSnapshot(target.environmentId);
  const thread = snapshot?.threads.find((entry) => entry.id === target.threadId);
  return thread ? presentThreadShell(target.environmentId, thread) : null;
}

export function readArchivedThreadShells(
  environmentId: EnvironmentId,
): ReadonlyArray<EnvironmentThreadShell> {
  const snapshot = readArchivedSnapshot(environmentId);
  return snapshot
    ? snapshot.threads.map((thread) => presentThreadShell(environmentId, thread))
    : [];
}

export function readArchivedProject(ref: ScopedProjectRef): EnvironmentProject | null {
  const snapshot = readArchivedSnapshot(ref.environmentId);
  const project = snapshot?.projects.find((entry) => entry.id === ref.projectId);
  return project ? scopeProject(ref.environmentId, project) : null;
}

export function readArchivedProjects(
  environmentId: EnvironmentId,
): ReadonlyArray<EnvironmentProject> {
  const snapshot = readArchivedSnapshot(environmentId);
  return snapshot ? snapshot.projects.map((project) => scopeProject(environmentId, project)) : [];
}

export function useArchivedThreadSnapshots(environmentIds: ReadonlyArray<EnvironmentId>): {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly error: string | null;
  readonly isLoading: boolean;
  readonly refresh: () => void;
} {
  const environmentKey = makeArchivedThreadsEnvironmentKey(environmentIds);
  const result = useAtomValue(archivedSnapshotsAtom(environmentKey));
  const refresh = () => {
    for (const environmentId of environmentIds) refreshArchivedThreadsForEnvironment(environmentId);
  };

  return {
    ...result,
    refresh,
  };
}
