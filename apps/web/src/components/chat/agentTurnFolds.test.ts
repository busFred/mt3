import { MessageId, NodeId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import { foldTurns, refusedRunKey } from "./agentTurnFolds";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

let minute = 0;
const at = () => `2026-12-29T10:${String(minute++).padStart(2, "0")}:00.000Z`;

function message(
  run: string,
  role: "user" | "assistant",
  text: string,
  createdBy: "user" | "agent" = "user",
): TimelineEntry {
  const createdAt = at();
  const id = MessageId.make(`${run}-${role}`);
  return {
    kind: "message",
    id,
    createdAt,
    message: {
      id,
      role,
      text,
      runId: RunId.make(run),
      streaming: false,
      createdAt,
      updatedAt: createdAt,
      ...(role === "user"
        ? { createdBy, creationSource: createdBy === "agent" ? "mcp" : "web" }
        : {}),
    },
  };
}

function work(
  run: string,
  id: string,
  item: object,
  extra: Partial<WorkLogEntry> = {},
): TimelineEntry {
  const createdAt = at();
  return {
    kind: "work",
    id,
    createdAt,
    entry: {
      id,
      createdAt,
      runId: RunId.make(run),
      label: id,
      tone: "info",
      projectedItem: { item: { id: TurnItemId.make(id), runId: RunId.make(run), ...item } },
      ...extra,
    } as WorkLogEntry,
  };
}

const report = (run: string) =>
  work(run, `${run}-report`, {
    type: "notification",
    outcome: "completed",
    source: { kind: "delegated_task", taskIds: [NodeId.make(run)] },
  });

const turn = (run: string, by: "user" | "agent") => [
  message(run, "user", `ask ${run}`, by),
  message(run, "assistant", `answer ${run}`),
];

function shown(
  entries: ReadonlyArray<TimelineEntry>,
  options: { open?: ReadonlyArray<string>; working?: string; agents?: boolean } = {},
) {
  const rows = entries.map((entry): MessagesTimelineRow =>
    entry.kind === "message"
      ? {
          kind: "message",
          id: entry.id,
          createdAt: entry.createdAt,
          message: entry.message,
          showAssistantMeta: true,
          showAssistantCopyButton: true,
          assistantCopyStreaming: false,
        }
      : {
          kind: "work",
          id: entry.id,
          createdAt: entry.createdAt,
          groupedEntries: entry.kind === "work" ? [entry.entry] : [],
          isExpandedToolGroup: false,
        },
  );
  return foldTurns({
    rows,
    timelineEntries: entries,
    latestRun: null,
    runningRunId: options.working ? RunId.make(options.working) : null,
    isWorking: options.working !== undefined,
    foldsAgentTurns: options.agents ?? true,
    openRunIds: new Set((options.open ?? []).map((run) => RunId.make(run))),
  }).map((row) =>
    row.kind === "agent-turns" && row.limit
      ? `[limit ${row.count}, ${row.limit.resetAt}${row.expanded ? " open" : ""}]`
      : row.kind === "agent-turns"
        ? `[${row.count}: ${row.lastText}${row.expanded ? " open" : ""}]`
        : row.id,
  );
}

describe("foldTurns", () => {
  it("boxes turns only agents started, and keeps the user's turns and the last answer", () => {
    const entries = [
      ...turn("a", "user"),
      ...turn("b", "agent"),
      report("c"),
      message("c", "assistant", "answer c\n\nmore"),
      ...turn("d", "agent"),
      ...turn("e", "user"),
    ];
    const visible = ["d-assistant", "e-user", "e-assistant"];
    expect(shown(entries)).toEqual(["a-user", "a-assistant", "[3: answer c]", ...visible]);
    expect(shown(entries, { open: ["c"] })).toEqual([
      "a-user",
      "a-assistant",
      "[3: answer c open]",
      "b-user",
      "b-assistant",
      "c-report",
      "c-assistant",
      "d-user",
      ...visible,
    ]);
  });

  it("counts what the app joined from helpers' results as agents' talk, and nothing else it sends", () => {
    const fromApp = (run: string, batchedMessageCount?: number) => {
      const entry = message(run, "user", `from the app ${run}`, "agent");
      if (entry.kind !== "message") throw new Error("not a message");
      return {
        ...entry,
        message: {
          ...entry.message,
          creationSource: "server" as const,
          ...(batchedMessageCount && { batchedMessageCount }),
        },
      };
    };
    const entries = [
      ...turn("a", "agent"),
      fromApp("b", 2),
      message("b", "assistant", "answer b"),
      ...turn("c", "agent"),
      fromApp("d"),
      message("d", "assistant", "answer d"),
    ];
    expect(shown(entries)).toEqual(["[3: answer b]", "c-assistant", "d-user", "d-assistant"]);
  });

  it("keeps a running turn in view, and the answer before it", () => {
    const entries = [...turn("a", "agent"), ...turn("b", "agent"), ...turn("c", "agent")];
    expect(shown(entries, { working: "c" })).toEqual([
      "[2: answer a]",
      "b-assistant",
      "c-user",
      "c-assistant",
    ]);
  });

  it("leaves questions, errors and what waits for the user between the boxes", () => {
    const visible = [
      work("b", "question", { type: "user_input_request", status: "completed" }),
      work("b", "error", { type: "error", status: "failed", failure: { class: "provider_error" } }),
      work("b", "approval", { type: "approval_request", status: "waiting" }),
    ];
    const entries = [
      ...turn("a", "agent"),
      message("b", "user", "ask b", "agent"),
      ...visible,
      message("b", "assistant", "answer b"),
      ...turn("c", "agent"),
    ];
    expect(shown(entries)).toEqual([
      "[2: answer a]",
      "question",
      "error",
      "approval",
      "[1: answer b]",
      "c-assistant",
    ]);
  });

  it("does not box a turn the user stepped into, or a single one", () => {
    const steered = [
      ...turn("a", "agent"),
      ...turn("b", "agent"),
      message("b", "user", "stop that"),
    ];
    expect(shown(steered)).toEqual(steered.map(({ id }) => id));
  });
});

describe("foldTurns with turns a usage limit refused", () => {
  const refusal = (run: string, resetAt: string | null = null) =>
    work(run, `${run}-limit`, {
      type: "error",
      status: "failed",
      parentItemId: null,
      failure: { class: "usage_limit", message: "Rate limit reached.", resetAt },
    });
  const refused = (run: string, by: "user" | "agent", resetAt?: string) => [
    message(run, "user", `ask ${run}`, by),
    message(run, "assistant", "API Error: 503 rate_limit_error"),
    refusal(run, resetAt),
  ];
  const ids = (run: string) => [`${run}-user`, `${run}-assistant`, `${run}-limit`];

  it("joins them whatever woke them, and opens to the rows and boxes of before", () => {
    const wake = work("c", "c-wake", { type: "notification", source: { kind: "command" } });
    const helper = work("c", "c-helper", { type: "subagent", status: "completed" });
    const entries = [
      ...turn("a", "agent"),
      ...refused("b", "agent", "22:00"),
      wake,
      message("c", "assistant", "API Error: 503 rate_limit_error"),
      refusal("c"),
      helper,
      ...refused("d", "agent"),
      ...refused("e", "agent"),
      ...turn("f", "user"),
    ];
    const before = ["a-user", "a-assistant"];
    const after = ["f-user", "f-assistant"];
    expect(shown(entries)).toEqual([...before, "[limit 4, 22:00]", ...after]);
    expect(shown(entries, { open: [refusedRunKey(RunId.make("d"))] })).toEqual([
      ...before,
      "[limit 4, 22:00 open]",
      ...ids("b"),
      "c-wake",
      "c-assistant",
      "c-limit",
      "c-helper",
      "[1: API Error: 503 rate_limit_error]",
      "d-limit",
      "e-user",
      "e-assistant",
      "e-limit",
      ...after,
    ]);
  });

  it("never hides the user's words, a turn that did work, the running turn or a single refusal", () => {
    const worked = [
      message("d", "user", "ask d", "agent"),
      work("d", "d-command", { type: "command_execution", status: "completed" }),
      refusal("d"),
    ];
    const entries = [
      ...refused("a", "agent"),
      ...refused("b", "user"),
      ...refused("c", "agent"),
      ...worked,
      ...refused("e", "agent"),
      ...refused("f", "agent"),
      ...refused("g", "agent"),
    ];
    expect(shown(entries, { working: "g", agents: false })).toEqual([
      ...ids("a"),
      ...ids("b"),
      ...ids("c"),
      ...worked.map(({ id }) => id),
      "[limit 2, null]",
      ...ids("g"),
    ]);
  });
});
