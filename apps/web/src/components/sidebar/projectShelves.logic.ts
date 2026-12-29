import type { OlderSettledShelfEnvironment } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isOlderSettledThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import type { SessionShelf } from "./sessionShelves";

export type PutAwayCounts = Readonly<Record<SessionShelf, number>>;

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "source">;

const projectKeyOf = (ref: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
}): string => `${ref.environmentId}:${ref.projectId}`;

/** How many sessions each project has put away, by `environment:project`, loaded or not. */
export function countPutAway(input: {
  readonly snoozed: readonly Thread[];
  readonly settled: readonly Thread[];
  /** Every thread the client holds, since the server counts the settled ones among them too. */
  readonly held: readonly Thread[];
  readonly older: ReadonlyMap<EnvironmentId, Pick<OlderSettledShelfEnvironment, "older">>;
  readonly archived: ReadonlyMap<string, number>;
  readonly inScope: (projectKey: string) => boolean;
}): ReadonlyMap<string, PutAwayCounts> {
  const unloaded = new Map<string, number>();
  const add = (counts: Map<string, number>, key: string, by: number) =>
    counts.set(key, (counts.get(key) ?? 0) + by);
  for (const [environmentId, { older }] of input.older)
    for (const [projectId, count] of older?.counts ?? [])
      add(unloaded, projectKeyOf({ environmentId, projectId }), count);
  for (const thread of input.held) {
    const older = input.older.get(thread.environmentId)?.older;
    if (older && isOlderSettledThreadShell(thread.source, older.beforeMs))
      add(unloaded, projectKeyOf(thread), -1);
  }
  const snoozed = new Map<string, number>();
  for (const thread of input.snoozed) add(snoozed, projectKeyOf(thread), 1);
  const settled = new Map([...unloaded].map(([key, count]) => [key, Math.max(0, count)] as const));
  for (const thread of input.settled) add(settled, projectKeyOf(thread), 1);
  return new Map(
    [...new Set([...snoozed.keys(), ...settled.keys(), ...input.archived.keys()])]
      .filter(input.inScope)
      .map((key) => [
        key,
        {
          snoozed: snoozed.get(key) ?? 0,
          settled: settled.get(key) ?? 0,
          archive: input.archived.get(key) ?? 0,
        },
      ]),
  );
}

export const sumPutAway = (
  counts: ReadonlyMap<string, PutAwayCounts>,
  projectKeys: Iterable<string>,
): PutAwayCounts => {
  const sum = { snoozed: 0, settled: 0, archive: 0 };
  for (const key of projectKeys) {
    const count = counts.get(key);
    if (!count) continue;
    sum.snoozed += count.snoozed;
    sum.settled += count.settled;
    sum.archive += count.archive;
  }
  return sum;
};

export const projectKeysOf = (group: Pick<SidebarProjectSnapshot, "memberProjectRefs">) =>
  group.memberProjectRefs.map(projectKeyOf);
