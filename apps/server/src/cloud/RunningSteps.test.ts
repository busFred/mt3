import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as RunningSteps from "./RunningSteps.ts";

it.effect("lists running steps, without background work and the ones that only wait", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-12-01T00:00:00.000Z";
    const insertThread = (id: string, rootThreadId: string, runStatus: string) =>
      Effect.all([
        sql`INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (${id}, 'project-1', ${id}, 'codex', 'full-access', 'default', ${at}, ${at},
          ${JSON.stringify({ lineage: { rootThreadId } })})`,
        sql`INSERT INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, status, requested_at, payload_json
        ) VALUES (${`run-${id}`}, ${id}, 1, 'codex', ${runStatus}, ${at}, '{}')`,
      ]);
    const insertItem = (
      threadId: string,
      nativeId: string,
      type: string,
      payload: object = {},
      status = "running",
    ) => sql`INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
      ) VALUES (${`${type}-${nativeId}`}, ${threadId}, ${`run-${threadId}`}, 1, ${type}, ${status},
        ${at}, ${JSON.stringify({ startedAt: at, nativeItemRef: { nativeId }, ...payload })})`;

    yield* insertThread("main", "main", "running");
    yield* insertThread("helper", "main", "running");
    yield* insertThread("ended", "ended", "completed");
    yield* insertThread("asks", "asks", "running");
    yield* insertThread("asks-alone", "asks-alone", "running");
    yield* insertThread("asks-to-delegate", "asks-to-delegate", "running");

    yield* insertItem("main", "build", "command_execution");
    yield* insertItem("helper", "read", "dynamic_tool", { toolName: "Read" });
    yield* insertItem("main", "wait", "dynamic_tool", {
      toolName: "mcp__t3-code__t3_thread_wait",
    });
    yield* insertItem("main", "monitor", "command_execution", { monitor: true });
    yield* insertItem("main", "asked", "command_execution");
    yield* insertItem("main", "asked", "approval_request", { requestKind: "command" }, "waiting");
    yield* insertItem("main", "dev-server", "command_execution");
    yield* insertItem("ended", "left-over", "command_execution");
    yield* insertItem("asks-alone", "call", "dynamic_tool", { toolName: "search" });
    yield* insertItem(
      "asks-alone",
      "mcp-elicitation:search",
      "approval_request",
      { requestKind: "mcp-elicitation" },
      "waiting",
    );
    // The question does not say which of the calls waits for it. Either may still run.
    yield* insertItem("asks", "call-1", "dynamic_tool", { toolName: "fetch" });
    yield* insertItem("asks", "call-2", "dynamic_tool", { toolName: "search" });
    yield* insertItem(
      "asks",
      "mcp-elicitation:docs",
      "approval_request",
      { requestKind: "mcp-elicitation" },
      "waiting",
    );
    // Here the question is of a call that is never counted.
    yield* insertItem("asks-to-delegate", "delegate", "dynamic_tool", {
      toolName: "mcp__t3-code__delegate_task",
    });
    yield* insertItem("asks-to-delegate", "at-work", "dynamic_tool", { toolName: "fetch" });
    yield* insertItem(
      "asks-to-delegate",
      "mcp-elicitation:t3-code",
      "approval_request",
      { requestKind: "mcp-elicitation" },
      "waiting",
    );
    yield* sql`INSERT INTO orchestration_v2_projection_provider_threads (
      provider_thread_id, thread_id, provider, status, updated_at, payload_json
    ) VALUES ('provider-main', 'main', 'codex', 'active', ${at},
      ${JSON.stringify({ pendingBackgroundTasks: [{ taskId: "bg", nativeItemId: "dev-server" }] })})`;

    const { list } = yield* RunningSteps.make();
    const startedAt = Date.parse(at);
    expect(
      (yield* list).map((step) => [
        step.threadId,
        step.sessionId,
        step.nativeItemId,
        step.startedAt,
      ]),
    ).toEqual([
      ["asks", "asks", "call-1", startedAt],
      ["asks", "asks", "call-2", startedAt],
      ["asks-to-delegate", "asks-to-delegate", "at-work", startedAt],
      ["helper", "main", "read", startedAt],
      ["main", "main", "build", startedAt],
    ]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
