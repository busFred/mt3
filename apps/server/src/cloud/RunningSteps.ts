import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface RunningStep {
  readonly threadId: string;
  /** The top-level thread: a subagent's steps count for the thread that started it. */
  readonly sessionId: string;
  readonly nativeItemId: string | null;
  readonly startedAt: number;
}

/** The commands, tool calls and file edits agents are in right now, without the ones that wait. */
export class RunningSteps extends Context.Service<
  RunningSteps,
  { readonly list: Effect.Effect<ReadonlyArray<RunningStep>> }
>()("t3/cloud/RunningSteps") {}

/** Tools that do nothing but wait for a person, another agent or background work. */
const WAITING_T3_TOOLS: ReadonlySet<string> = new Set([
  "ask_user",
  "delegate_task",
  "request_secret",
  "t3_background_wait",
  "t3_thread_wait",
  "task_status",
]);
const WAITING_AGENT_TOOLS: ReadonlySet<string> = new Set([
  "AskUserQuestion",
  "ExitPlanMode",
  "Monitor",
  "TaskOutput",
]);

const onlyWaits = (toolName: string) => {
  const t3Tool = resolveT3McpToolId(toolName);
  return t3Tool === null ? WAITING_AGENT_TOOLS.has(toolName) : WAITING_T3_TOOLS.has(t3Tool);
};

const isRequest = (type: string) => type === "approval_request" || type === "user_input_request";

interface OpenItemRow {
  readonly itemId: string;
  readonly threadId: string;
  readonly sessionId: string;
  readonly type: string;
  readonly status: string;
  readonly nativeItemId: string | null;
  readonly toolName: string | null;
  readonly monitor: number | null;
  readonly startedAt: number;
}

export const make = Effect.fn("RunningSteps.make")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A subagent of some providers has no run, so its steps belong to its session's.
  // The status and CASE conditions repeat the ones of the partial indexes, or SQLite ignores them.
  const openItems = sql<OpenItemRow>`
    SELECT
      item.turn_item_id AS "itemId",
      item.thread_id AS "threadId",
      coalesce(json_extract(thread.payload_json, '$.lineage.rootThreadId'), item.thread_id)
        AS "sessionId",
      item.type AS "type",
      item.status AS "status",
      json_extract(item.payload_json, '$.nativeItemRef.nativeId') AS "nativeItemId",
      json_extract(item.payload_json, '$.toolName') AS "toolName",
      json_extract(item.payload_json, '$.monitor') AS "monitor",
      unixepoch(coalesce(json_extract(item.payload_json, '$.startedAt'), item.updated_at)) * 1000
        AS "startedAt"
    FROM orchestration_v2_projection_turn_items AS item
      INDEXED BY orchestration_v2_projection_turn_items_active_run_idx
    CROSS JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = item.thread_id
    WHERE item.status IN ('pending', 'running', 'waiting')
      AND item.type IN (
        'command_execution', 'dynamic_tool', 'file_change', 'web_search', 'file_search',
        'approval_request', 'user_input_request'
      )
      AND thread.deleted_at IS NULL
      AND json_valid(item.payload_json) AND json_valid(thread.payload_json)
      AND CASE WHEN item.run_id IS NOT NULL
        THEN EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs AS run
          WHERE run.run_id = item.run_id
            AND run.status IN ('preparing', 'starting', 'running', 'waiting')
        )
        ELSE EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runs AS run
          WHERE run.thread_id = json_extract(thread.payload_json, '$.lineage.rootThreadId')
            AND run.status IN ('preparing', 'starting', 'running', 'waiting')
        ) END
  `;
  const backgroundTasks = sql<{
    readonly itemId: string | null;
    readonly nativeItemId: string | null;
    readonly taskId: string | null;
  }>`
    SELECT
      json_extract(task.value, '$.itemId') AS "itemId",
      json_extract(task.value, '$.nativeItemId') AS "nativeItemId",
      json_extract(task.value, '$.taskId') AS "taskId"
    FROM orchestration_v2_projection_provider_threads AS provider_thread
      INDEXED BY orchestration_v2_projection_provider_threads_pending_tasks_idx
    CROSS JOIN json_each(
      CASE WHEN json_valid(provider_thread.payload_json)
        THEN provider_thread.payload_json ELSE '{}' END,
      '$.pendingBackgroundTasks'
    ) AS task
    WHERE CASE WHEN json_valid(provider_thread.payload_json)
      THEN json_array_length(provider_thread.payload_json, '$.pendingBackgroundTasks') > 0
      ELSE 0 END
  `;

  return RunningSteps.of({
    list: Effect.gen(function* () {
      const [items, tasks] = yield* Effect.all([openItems, backgroundTasks]);
      const background = new Set(
        tasks.flatMap((task) => [task.itemId, task.nativeItemId, task.taskId]),
      );
      // A question that does not name its call leaves every call counted: waiting for too much costs
      // a few minutes, while too little cuts off a call at work.
      const asked = new Set(
        items
          .filter(({ type, status }) => status === "waiting" && isRequest(type))
          .map(({ nativeItemId }) => nativeItemId),
      );
      return items.filter(
        (item) =>
          item.status === "running" &&
          !isRequest(item.type) &&
          item.monitor !== 1 &&
          !background.has(item.itemId) &&
          (item.nativeItemId === null ||
            (!background.has(item.nativeItemId) && !asked.has(item.nativeItemId))) &&
          (item.toolName === null || !onlyWaits(item.toolName)),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not read the running steps; the update does not wait for them.", {
          cause,
        }).pipe(Effect.as([])),
      ),
      Effect.withSpan("RunningSteps.list"),
    ),
  });
});

export const layer = Layer.effect(RunningSteps, make());
