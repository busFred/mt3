import { MessageId, NodeId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import { foldAgentTurns } from "./agentTurnFolds";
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
  options: { open?: ReadonlyArray<string>; working?: string } = {},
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
  return foldAgentTurns({
    rows,
    timelineEntries: entries,
    latestRun: null,
    runningRunId: options.working ? RunId.make(options.working) : null,
    isWorking: options.working !== undefined,
    openRunIds: new Set((options.open ?? []).map((run) => RunId.make(run))),
  }).map((row) =>
    row.kind === "agent-turns"
      ? `[${row.count}: ${row.lastText}${row.expanded ? " open" : ""}]`
      : row.id,
  );
}

describe("foldAgentTurns", () => {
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
      work("b", "error", { type: "error", status: "failed" }),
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
