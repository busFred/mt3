import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsWorkEntry } from "@t3tools/contracts/beadsWork";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { makeThreadFixture } from "~/test-fixtures";

export const HERE = EnvironmentId.make("workstation");
export const THERE = EnvironmentId.make("server");
const START = Date.parse("2027-01-01T08:00:00.000Z");
/** That many minutes after the first session began. */
export const at = (minutes: number) => new Date(START + minutes * 60_000).toISOString();

export function makeSession(
  id: string,
  {
    from,
    how = "helper",
    machine = HERE,
    status = "completed",
    began = 0,
    ...shell
  }: {
    readonly from?: string | undefined;
    /** Started by an agent as its helper, from a linked machine, or as a session of its own. */
    readonly how?: "helper" | "linked" | "launched" | "fork" | "sideChat";
    readonly machine?: EnvironmentId;
    readonly status?: "completed" | "running" | "failed" | "interrupted";
    readonly began?: number;
  } & Partial<Omit<OrchestrationV2ThreadShell, "id" | "status">> = {},
) {
  const base = makeThreadFixture({ id: ThreadId.make(id), title: id }).source;
  const parent = from === undefined ? null : ThreadId.make(from);
  const time = DateTime.makeUnsafe(at(began));
  const isInside = how === "helper" || how === "fork" || how === "sideChat";
  return presentThreadShell(machine, {
    ...base,
    projectId: ProjectId.make("online-store"),
    lineage: {
      rootThreadId: isInside && parent ? parent : base.id,
      parentThreadId: isInside ? parent : null,
      relationshipToParent:
        parent === null || !isInside ? null : how === "helper" ? "subagent" : "fork",
      ...(how === "sideChat" ? { sideChat: true } : {}),
    },
    ...(how === "linked" && parent
      ? { delegatedFrom: { environmentId: HERE, threadId: parent, title: "" } }
      : {}),
    ...(how === "launched" && parent
      ? { launchedFrom: { threadId: parent, ...(machine === HERE ? {} : { environmentId: HERE }) } }
      : {}),
    status,
    latestRunId: RunId.make(`run-${id}`),
    activeRunId: status === "running" ? RunId.make(`run-${id}`) : null,
    latestRunStartedAt: time,
    latestRunCompletedAt: status === "running" ? null : time,
    createdAt: time,
    updatedAt: time,
    lastVisitedAt: time,
    ...shell,
  });
}

export const makeEntry = (
  id: string,
  entry: Partial<Omit<BeadsWorkEntry, "madeBy" | "takenBy">> & {
    readonly madeBy?: string;
    readonly takenBy?: string;
  } = {},
): BeadsWorkEntry => ({
  bookId: "book",
  id,
  title: id,
  status: entry.takenBy === undefined ? "open" : "claimed",
  since: at(0),
  waitsFor: [],
  proof: null,
  claimedAs: entry.takenBy ?? null,
  ...entry,
  madeBy: entry.madeBy === undefined ? null : ThreadId.make(entry.madeBy),
  takenBy: entry.takenBy === undefined ? null : ThreadId.make(entry.takenBy),
});
