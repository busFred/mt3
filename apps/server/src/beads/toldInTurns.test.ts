import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type AgentNotes, agentNotesChange } from "@t3tools/provider-core/server/agentNotes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BeadsTold from "./BeadsTold.ts";

const threadId = ThreadId.make("thread:garden");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const book = (call: string): AgentNotes => ({
  kind: "book",
  bookId: "1abc",
  of: "project",
  name: "Garden plan",
  reach: { call },
});

it.live("a session starts with its notes and hears of others with the next message, once", () =>
  Effect.gen(function* () {
    const workspace = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const now = yield* Ref.make(book("bd -C /garden"));
    const known = yield* Ref.make<AgentNotes | null>(null);
    const layerTold = Layer.succeed(BeadsTold.BeadsTold, {
      text: () => Effect.succeed(""),
      state: () => Effect.succeed({ state: "none", counts: null, problem: null, instructions: "" }),
      ofThread: () => Ref.get(now),
      change: Effect.fn(function* ({ hasStarted }) {
        const notes = yield* Ref.get(now);
        const isNews = hasStarted && (yield* Ref.get(known)) !== notes;
        return {
          note: isNews ? agentNotesChange(notes, null) : "",
          delivered: Ref.set(known, notes),
        };
      }),
    });
    const layer = ProviderReplayHarness.layerWithRegistry(
      {
        name: "told-in-turns",
        runtimePolicyOverride: {
          cwd: workspace,
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        },
      },
      ProviderAdapterRegistry.layerSingle(
        makeCapturingCodexAdapter(turns, { response: "Done.", modelSelection }),
      ),
      { databaseLayer: SqlitePersistence.layerMemory },
    ).pipe(Layer.provide(layerTold));
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const by = { createdBy: "user", creationSource: "web", threadId } as const;
      yield* orchestrator.dispatch({
        ...by,
        type: "thread.create",
        commandId: CommandId.make("create"),
        projectId: ProjectId.make("garden"),
        title: "Water the beans",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: workspace,
      });
      const send = Effect.fn(function* (text: string) {
        yield* orchestrator.dispatch({
          ...by,
          type: "message.dispatch",
          commandId: CommandId.make(`send ${text}`),
          messageId: MessageId.make(text),
          text,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        yield* orchestrator.streamStoredEvents.pipe(
          Stream.mapEffect(() => orchestrator.getThreadProjection(threadId)),
          Stream.filter(({ runs }) => runs.at(-1)?.status === "completed"),
          Stream.runHead,
        );
        return (yield* Ref.get(turns)).at(-1)!;
      });

      const first = yield* send("one");
      assert.strictEqual(first.text, "one");
      assert.deepStrictEqual(first.notes, book("bd -C /garden"));
      yield* Ref.set(now, book("bd -C /spring"));
      const second = yield* send("two");
      assert.include(second.text, "your notes changed");
      assert.include(second.text, "`bd -C /spring <command>`");
      assert.isTrue(second.text.endsWith("two"));
      assert.strictEqual((yield* send("three")).text, "three");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
);
