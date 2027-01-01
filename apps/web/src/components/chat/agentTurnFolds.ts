import type { RunId } from "@t3tools/contracts/baseSchemas";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { isRefusalText, showsWorkBeforeRefusal } from "@t3tools/shared/orchestrationV2ThreadError";

import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";
import {
  timelineRowHistoryEndOrdinal,
  type MessagesTimelineRow,
  type TimelineLatestRun,
} from "./MessagesTimeline.logic";

export type AgentTurnsRow = Extract<MessagesTimelineRow, { kind: "agent-turns" }>;

/**
 * Whether a message is agents' talk: sent by an agent, or joined by the app from the results of
 * helpers and what agents sent, which it then sends in its own name.
 */
export function isAgentsMessage(message: ChatMessage): boolean {
  const { attribution } = resolveUserMessagePresentation(message);
  return (
    attribution === "agent" ||
    (attribution === "t3code" && message.batchedMessageCount !== undefined)
  );
}

interface AgentRun {
  /** Reports of helpers, which start a turn without a message. */
  reports: number;
  startedByOther: boolean;
  messages: number;
}

const isOpenStatus = (status: string | undefined) =>
  status === "pending" || status === "running" || status === "waiting";

export function timelineEntryRunId(entry: TimelineEntry): RunId | null {
  switch (entry.kind) {
    case "message":
      return entry.message.runId ?? null;
    case "work":
      return entry.entry.runId ?? null;
    case "event":
      return entry.projectedItem.item.runId;
    case "proposed-plan":
      return entry.proposedPlan.runId;
    default:
      return entry.runId ?? null;
  }
}

function helperReport(entry: TimelineEntry) {
  const item = entry.kind === "work" ? entry.entry.projectedItem?.item : undefined;
  return item?.type === "notification" &&
    (item.source.kind === "delegated_task" || item.source.kind === "subagent")
    ? item
    : null;
}

/** The runs only agents started, by a message to this thread or by the report of a helper. */
function agentRuns(
  entries: ReadonlyArray<TimelineEntry>,
  activeRunIds: ReadonlySet<RunId>,
): ReadonlyMap<RunId, AgentRun> {
  const runs = new Map<RunId, AgentRun>();
  for (const entry of entries) {
    const runId = timelineEntryRunId(entry);
    if (runId === null) continue;
    const fromUserSide = entry.kind === "message" && entry.message.role === "user";
    const report = helperReport(entry);
    if (!fromUserSide && !report) continue;
    const run = runs.get(runId) ?? { reports: 0, messages: 0, startedByOther: false };
    runs.set(runId, run);
    if (report) run.reports += 1;
    else if (entry.kind === "message" && isAgentsMessage(entry.message)) run.messages += 1;
    else run.startedByOther = true;
  }
  for (const [runId, run] of runs) {
    if (run.startedByOther || activeRunIds.has(runId)) runs.delete(runId);
  }
  return runs;
}

interface RefusedRun {
  /** Where the refusal stands among the entries. */
  readonly index: number;
  readonly refusal: string;
  readonly resetAt: string | null;
}

/** Whether an entry of a refused run is more than what woke the run and the refusal itself. */
function isMoreThanRefusal(entry: TimelineEntry, index: number, run: RefusedRun): boolean {
  if (entry.kind === "message") {
    if (entry.message.role === "assistant") return !isRefusalText(entry.message.text, run.refusal);
    const { attribution } = resolveUserMessagePresentation(entry.message);
    return attribution === null || attribution === "guest";
  }
  const item =
    entry.kind === "work"
      ? entry.entry.projectedItem?.item
      : entry.kind === "event"
        ? entry.projectedItem.item
        : undefined;
  if (!item) return true;
  // What woke the run is not its work, and neither is a helper of an earlier turn that ended after it.
  if (item.type === "notification") return false;
  if (item.type === "subagent" && index > run.index) return isOpenStatus(item.status);
  return showsWorkBeforeRefusal(item, run.refusal);
}

/** The ended runs that a usage limit refused before they did any work, and that no person started. */
function refusedRuns(
  entries: ReadonlyArray<TimelineEntry>,
  runningRunId: RunId | null,
  latestRun: TimelineLatestRun | null,
): ReadonlyMap<RunId, RefusedRun> {
  const runs = new Map<RunId, RefusedRun>();
  for (const [index, entry] of entries.entries()) {
    const item = entry.kind === "work" ? entry.entry.projectedItem?.item : undefined;
    if (
      item?.type !== "error" ||
      item.status !== "failed" ||
      item.failure.class !== "usage_limit" ||
      item.parentItemId !== null ||
      item.runId === null
    )
      continue;
    const { message: refusal, resetAt = null } = item.failure;
    runs.set(item.runId, { index, refusal, resetAt });
  }
  if (runningRunId !== null) runs.delete(runningRunId);
  if (latestRun && latestRun.status !== "failed") runs.delete(latestRun.runId);
  if (runs.size < 2) return new Map();
  for (const [index, entry] of entries.entries()) {
    const runId = timelineEntryRunId(entry);
    const run = runId === null ? undefined : runs.get(runId);
    if (run && isMoreThanRefusal(entry, index, run)) runs.delete(runId!);
  }
  return runs;
}

/** The key that keeps the block of a refused run open, apart from the box of agents' turns in it. */
export const refusedRunKey = (runId: RunId) => `limit:${runId}` as RunId;

interface RefusedBlock {
  readonly end: number;
  readonly row: AgentTurnsRow;
}

/** Every stretch of two or more refused turns, by the index of its first row. */
function refusedBlocks(
  rows: ReadonlyArray<MessagesTimelineRow>,
  refused: ReadonlyMap<RunId, RefusedRun>,
  openRunIds: ReadonlySet<RunId>,
): ReadonlyMap<number, RefusedBlock> {
  const blocks = new Map<number, RefusedBlock>();
  if (refused.size < 2) return blocks;
  let runIds = new Set<RunId>();
  let start = 0;
  const end = (index: number) => {
    const ids = [...runIds];
    runIds = new Set();
    if (ids.length < 2) return;
    const expanded = ids.some((runId) => openRunIds.has(refusedRunKey(runId)));
    const resetAt = ids.map((runId) => refused.get(runId)!.resetAt).findLast((at) => at !== null);
    const box = boxRow(rows.slice(start, index), ids, ids.length, expanded);
    blocks.set(start, {
      end: index,
      row: { ...box, id: `limit-${box.id}`, limit: { resetAt: resetAt ?? null } },
    });
  };
  for (const [index, row] of rows.entries()) {
    const runId = rowRunId(row);
    if (runId && refused.has(runId)) {
      if (runIds.size === 0) start = index;
      runIds.add(runId);
    } else {
      end(index);
    }
  }
  end(rows.length);
  return blocks;
}

function rowRunId(row: MessagesTimelineRow): RunId | null | undefined {
  switch (row.kind) {
    case "message":
    case "assistant-meta":
      return row.message.runId ?? null;
    case "work":
    case "work-live":
      return row.groupedEntries[0]?.runId;
    case "work-toggle":
    case "attempt-fold":
      return row.runId;
    case "turn-fold": {
      // Work after a steer folds under a key of its own.
      const steer = row.runId.indexOf(":steer:");
      return steer < 0 ? row.runId : (row.runId.slice(0, steer) as RunId);
    }
    case "event":
      return row.projectedItem.item.runId;
    case "proposed-plan":
      return row.proposedPlan.runId;
    default:
      return undefined;
  }
}

function workNeedsTheUser(entry: WorkLogEntry): boolean {
  const item = entry.projectedItem?.item;
  return (
    entry.questionAnswer !== undefined ||
    entry.sourceActivityKind === "runtime.error" ||
    entry.itemType === "system_notice" ||
    item?.type === "error" ||
    item?.type === "user_input_request" ||
    (item?.type === "approval_request" && isOpenStatus(item.status)) ||
    (item?.type === "notification" && item.outcome === "failed")
  );
}

/** What stays in view: questions, errors, what waits for the user, and what was made for the user. */
function staysVisible(row: MessagesTimelineRow): boolean {
  switch (row.kind) {
    case "message":
    case "assistant-meta":
    case "turn-fold":
    case "attempt-fold":
    case "work-toggle":
    case "viewed-images":
    case "context-compaction":
      return false;
    case "work":
      return row.groupedEntries.some(workNeedsTheUser);
    case "event": {
      const { item } = row.projectedItem;
      return (
        item.type !== "thread_created" && (item.type !== "subagent" || isOpenStatus(item.status))
      );
    }
    default:
      return true;
  }
}

const firstParagraph = (text: string) => text.trim().split(/\n\s*\n/, 1)[0]!;

function boxRow(
  hidden: ReadonlyArray<MessagesTimelineRow>,
  runIds: ReadonlyArray<RunId>,
  count: number,
  expanded: boolean,
): AgentTurnsRow {
  const messages = hidden.flatMap((row) => (row.kind === "message" ? [row.message] : []));
  const last =
    messages.findLast((message) => message.role === "assistant" && /\S/.test(message.text)) ??
    messages.at(-1);
  const times = hidden.flatMap((row) => (row.createdAt === null ? [] : [row.createdAt]));
  const historyEndOrdinal = expanded
    ? undefined
    : hidden.map(timelineRowHistoryEndOrdinal).findLast((ordinal) => ordinal !== undefined);
  return {
    kind: "agent-turns",
    id: `agent-turns:${hidden[0]!.id}`,
    createdAt: times[0] ?? "",
    endedAt: times.at(-1) ?? "",
    runIds,
    count,
    lastText: last ? firstParagraph(resolveUserMessagePresentation(last).text) : "",
    expanded,
    ...(historyEndOrdinal === undefined ? {} : { historyEndOrdinal }),
  };
}

/**
 * Puts every stretch of consecutive turns that only agents started into one box. The last answer
 * of a stretch stays in view, so a result the user has read is still there after the next message.
 * Turns in a row that a usage limit refused go into one block, which holds such boxes once open.
 */
export function foldTurns(input: {
  readonly rows: MessagesTimelineRow[];
  readonly timelineEntries: ReadonlyArray<TimelineEntry>;
  readonly latestRun: TimelineLatestRun | null;
  readonly runningRunId: RunId | null;
  readonly isWorking: boolean;
  readonly foldsAgentTurns: boolean;
  /** A box with one of these runs is open, and a block with the `refusedRunKey` of one. */
  readonly openRunIds: ReadonlySet<RunId>;
}): MessagesTimelineRow[] {
  const { rows, latestRun } = input;
  const activeRunIds = new Set<RunId>();
  if (input.runningRunId !== null) activeRunIds.add(input.runningRunId);
  if (latestRun && (input.isWorking || latestRun.status !== "completed"))
    activeRunIds.add(latestRun.runId);
  const blocks = refusedBlocks(
    rows,
    refusedRuns(input.timelineEntries, input.runningRunId, latestRun),
    input.openRunIds,
  );
  const agentsOwn: ReadonlyMap<RunId, AgentRun> = input.foldsAgentTurns
    ? agentRuns(input.timelineEntries, activeRunIds)
    : new Map();
  const runs: ReadonlyMap<RunId, AgentRun> = agentsOwn.size < 2 ? new Map() : agentsOwn;
  if (runs.size === 0 && blocks.size === 0) return rows;

  const result: MessagesTimelineRow[] = [];
  let changed = false;
  let stretch: { readonly row: MessagesTimelineRow; readonly runId: RunId }[] = [];

  const flush = () => {
    const current = stretch;
    stretch = [];
    const startsOf = (runId: RunId) => {
      const run = runs.get(runId)!;
      return run.messages + run.reports;
    };
    const total = [...new Set(current.map(({ runId }) => runId))].reduce(
      (sum, runId) => sum + startsOf(runId),
      0,
    );
    if (total < 2) {
      for (const { row } of current) result.push(row);
      return;
    }
    const answerIndex = current.findLastIndex(
      ({ row }) =>
        row.kind === "message" && row.message.role === "assistant" && /\S/.test(row.message.text),
    );
    const nextTurn = current.findIndex(
      ({ row }, index) =>
        index > answerIndex && row.kind === "message" && row.message.role === "user",
    );
    const answerEnd = nextTurn < 0 ? current.length : nextTurn;
    const counted = new Set<RunId>();
    let hidden: typeof current = [];
    const flushBox = () => {
      const box = hidden;
      hidden = [];
      const runIds = [...new Set(box.map(({ runId }) => runId))];
      let count = 0;
      for (const runId of runIds) {
        if (!counted.has(runId)) count += startsOf(runId);
      }
      if (count === 0 || box.length < 2) {
        for (const { row } of box) result.push(row);
        return;
      }
      for (const runId of runIds) counted.add(runId);
      changed = true;
      const boxedRows = box.map(({ row }) => row);
      const expanded = runIds.some((runId) => input.openRunIds.has(runId));
      result.push(boxRow(boxedRows, runIds, count, expanded));
      if (expanded) result.push(...boxedRows);
    };
    for (const [index, each] of current.entries()) {
      const isLastAnswer = answerIndex >= 0 && index >= answerIndex && index < answerEnd;
      if (isLastAnswer || staysVisible(each.row)) {
        flushBox();
        result.push(each.row);
      } else {
        hidden.push(each);
      }
    }
    flushBox();
  };

  let previousRunId: RunId | null = null;
  let blockEnd = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (index === blockEnd) flush();
    const block = blocks.get(index);
    if (block) {
      flush();
      changed = true;
      result.push(block.row);
      blockEnd = block.end;
      if (!block.row.expanded) {
        index = block.end - 1;
        previousRunId = null;
        continue;
      }
    }
    const own = rowRunId(row);
    // A row that names no run, such as a compaction, belongs to the turn it stands in.
    const runId: RunId | null = own === undefined ? previousRunId : own;
    previousRunId = runId;
    if (runId !== null && runs.has(runId)) {
      stretch.push({ row, runId });
      continue;
    }
    flush();
    result.push(row);
  }
  flush();
  return changed ? result : rows;
}
