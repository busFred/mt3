import { assert, describe, it } from "@effect/vitest";
import { ScheduledTaskId, RuntimeRequestId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import { queuedRunsInDeliveryOrder } from "../src/orchestration-v2/QueuedRunOrder.ts";

const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const altModel = { instanceId: ProviderInstanceId.make("codex_alt"), model: "gpt-5.5" };
const claudeModel = { instanceId: ProviderInstanceId.make("claude"), model: "claude-sonnet-4-6" };

describe("Spec: Queue and Holds", () => {
  it.effect.each(["provider_error", "usage_limit"] as const)(
    "holds a queued message after a %s failure until resumed or reset passes",
    (failureClass) => {
      const story = Story.make({ name: `queue-hold-${failureClass}` });
      const t1 = Thread.ref(`queue-hold-${failureClass}`);
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "queued")),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Provider failed",
            class: failureClass,
            code: "provider_failed",
            ...(failureClass === "usage_limit" ? { resetInMs: 60 * 60_000 } : {}),
          }),
        ),
        ...(failureClass === "provider_error"
          ? [
              Story.runs(t1, ["failed", "queued:held"]),
              Story.when(Thread.resumeQueue(t1)),
              Story.turnStarts(t1, "queued"),
              Story.emit(Provider.turnCompleted(t1)),
              Story.runs(t1, ["failed", "completed"]),
            ]
          : [
              Story.resumeQueuedRuns(),
              Story.runs(t1, ["failed", "queued"]),
              Story.projection(t1, (p) => {
                assert.isFalse(p.turnItems.some((item) => item.runId === p.runs[1]?.id));
              }),
              Story.when(Thread.resumeQueue(t1)),
              Story.rejected("OrchestratorDispatchError", /Continue the limited thread/),
              Story.runs(t1, ["failed", "queued"]),
            ]),
      );
    },
  );

  it.effect("releases held agent messages once a later run completes, not the user's", () => {
    const story = Story.make({ name: "queue-release-held-agent" });
    const t1 = Thread.ref("held-agent");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "agent-issue", { createdBy: "agent", creationSource: "server" }),
        Thread.queue(t1, "user-follow-up"),
      ),
      Story.emit(Provider.turnFailed(t1, { message: "transient 502" })),
      Story.runs(t1, ["failed", "queued:held", "queued:held"]),

      // A new turn completing releases the held agent message while leaving the user's held.
      Story.when(Thread.send(t1, "tick", { createdBy: "agent", creationSource: "server" })),
      Story.turnStarts(t1, "tick"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "agent-issue"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "completed", "completed"]),
    );
  });

  it.effect.each(["the reset passes", "the user resumes"] as const)(
    "holds a limited provider's queue through another provider's turn until %s",
    (release) => {
      const story = Story.make({
        name: `queue-limit-switch-${release}`,
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref(`limit-switch-${release}`);
      return story(
        Story.when(Thread.create(t1, { modelSelection: codexModel })),
        Story.when(Thread.send(t1, "limited")),
        Story.turnStarts(t1, "limited"),
        Story.when(Thread.queue(t1, "queued-codex", { modelSelection: codexModel })),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Usage limit reached",
            class: "usage_limit",
            code: "usage_limit",
            resetInMs: 60 * 60_000,
          }),
        ),

        // A turn on another provider unloads codex and completes while codex remains limited.
        Story.when(Thread.send(t1, "alt-turn", { modelSelection: altModel })),
        Story.call(story.providers.codex.unloadThread, { threadId: t1 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, { threadId: t1, text: /alt-turn/ }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.resumeQueuedRuns(),
        Story.runs(t1, ["failed", "queued", "completed"]),

        ...(release === "the reset passes"
          ? [Story.advance("61 minutes"), Story.resumeQueuedRuns()]
          : [
              Story.when(Thread.resumeQueue(t1)),
              Story.call(story.providers.codex_alt.unloadThread, { threadId: t1 }),
              Story.succeed(story.providers.codex_alt.unloadThread),
            ]),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /queued-codex/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "completed"]),
      );
    },
  );

  it.effect(
    "starts queued agent and scheduled deliveries on a model selection set while they waited",
    () => {
      const picked = { ...codexModel, model: "gpt-5.5" };
      const story = Story.make({
        name: "queue-later-model-pick",
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref("later-pick-agent");
      const t2 = Thread.ref("later-pick-scheduled");
      return story(
        // Agent message with no explicit model inherits the selection picked while waiting.
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "agent msg", { createdBy: "agent", creationSource: "mcp" })),
        Story.when(Thread.setModel(t1, picked)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.call(story.providers.codex.applyModelSelection, { threadId: t1 }),
        Story.succeed(story.providers.codex.applyModelSelection),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /agent msg/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, picked);
          assert.deepEqual(p.thread.modelSelection, picked);
        }),

        // Scheduled task delivery follows a provider/model change made while the queue was held.
        Story.runningTurn(t2, "busy"),
        Story.when(
          Thread.queue(t2, "scheduled prompt", {
            scheduledTaskId: ScheduledTaskId.make("task:later-pick"),
          }),
        ),
        Story.when(Thread.stop(t2)),
        Story.call(story.providers.codex.interruptTurn, { threadId: t2 }),
        Story.succeed(story.providers.codex.interruptTurn),
        Story.emit(Provider.turnInterrupted(t2)),
        Story.when(Thread.setModel(t2, altModel)),
        Story.when(Thread.resumeQueue(t2)),
        Story.call(story.providers.codex.unloadThread, { threadId: t2 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, {
          threadId: t2,
          text: /scheduled prompt/,
        }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t2)),
        Story.emit(Provider.turnCompleted(t2)),
        Story.projection(t2, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, altModel);
          assert.equal(p.thread.providerInstanceId, altModel.instanceId);
        }),
      );
    },
  );

  it.effect("places held queued messages after a continuation that started first", () => {
    const story = Story.make({ name: "queue-continuation-order" });
    const t1 = Thread.ref("continuation-order");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "first-queued"), Thread.queue(t1, "second-queued")),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.runs(t1, ["interrupted", "queued:held", "queued:held"]),

      Story.when(Thread.send(t1, "continue")),
      Story.turnStarts(t1, "continue"),
      Story.when(Thread.resumeQueue(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "first-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "second-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => {
        const texts = p.runs.map(
          (run) => p.messages.find((msg) => msg.id === run.userMessageId)?.text,
        );
        assert.deepEqual(texts, ["active", "continue", "first-queued", "second-queued"]);
        const ordinals = p.runs.map((run) => run.ordinal);
        assert.deepEqual(
          ordinals,
          ordinals.toSorted((a, b) => a - b),
        );
      }),
    );
  });

  it.effect(
    "rejects moving a queued message ahead of a wake notification and starts wakes behind a failure",
    () => {
      const story = Story.make({ name: "queue-wake-ordering" });
      const t1 = Thread.ref("wake-ordering");
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(
          Thread.queue(t1, "provider-wake", {
            createdBy: "agent",
            creationSource: "provider",
            notification: {
              source: { kind: "background_task" },
              outcome: "updated",
              summary: "Background activity updated",
            },
          }),
          Thread.queue(t1, "queued-user"),
        ),
        // Wake notifications stay ahead of user-queued messages.
        Story.when(Thread.reorderQueued(t1, 1, 0)),
        Story.rejected("OrchestratorDispatchError", /cannot be reordered ahead/),

        // When the active run fails, the provider wake still starts while the user's message is held.
        Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
        Story.turnStarts(t1, "provider-wake"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "queued:held"]),
      );
    },
  );

  it.effect.each(["save", "cancel", "remove", "move"] as const)(
    "keeps a message being edited and the user's later ones until %s, while agents' go on",
    (end) => {
      const story = Story.make({ name: `queue-edit-hold-${end}` });
      const t1 = Thread.ref(`edit-hold-${end}`);
      const fromLead = {
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: Thread.ref("lead"),
      } as const;
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(
          Thread.queue(t1, "OLD"),
          Thread.queue(t1, "ALPHA", fromLead),
          Thread.queue(t1, "SECOND"),
          Thread.queue(t1, "BRAVO", fromLead),
        ),
        Story.when(Thread.holdForEdit(t1, 0)),
        Story.emit(Provider.turnCompleted(t1)),
        // The user's messages do not part the agents' ones they let pass.
        Story.turnStarts(t1, /2 queued messages[\s\S]*ALPHA[\s\S]*BRAVO/),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["completed", "queued", "completed", "queued", "cancelled"]),

        // Another window's message keeps its place too, on an idle thread.
        Story.when(Thread.send(t1, "THIRD")),
        Story.runs(t1, ["completed", "queued", "completed", "queued", "cancelled", "queued"]),

        Story.when(
          end === "save"
            ? Thread.editQueued(t1, 0, { text: "NEW", opened: "now" })
            : end === "cancel"
              ? Thread.holdForEdit(t1, 0, false)
              : end === "remove"
                ? Thread.cancelQueued(t1, 0)
                : Thread.reorderQueued(t1, 1, 0),
        ),
        ...(end === "save" || end === "cancel"
          ? [
              Story.turnStarts(t1, end === "save" ? "NEW" : "OLD"),
              Story.emit(Provider.turnCompleted(t1)),
            ]
          : []),
        Story.turnStarts(t1, "SECOND"),
        Story.emit(Provider.turnCompleted(t1)),
        ...(end === "move"
          ? [
              Story.runs(t1, [
                "completed",
                "queued",
                "completed",
                "completed",
                "cancelled",
                "queued",
              ]),
            ]
          : [Story.turnStarts(t1, "THIRD"), Story.emit(Provider.turnCompleted(t1))]),
      );
    },
  );

  it.effect.each(
    (["running", "stopped"] as const).flatMap((state) =>
      (["all", "mine", "agents"] as const).map((choice) => [choice, state] as const),
    ),
  )("sends %s waiting messages as one while the turn is %s", ([choice, state]) => {
    const name = `queue-send-together-${choice}-${state}`;
    const t1 = Thread.ref(name);
    const fromLead = {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: Thread.ref("lead"),
    } as const;
    const text = {
      all: /4 queued messages that the user sent together[\s\S]*by the user\.\]\nFIRST[\s\S]*ALPHA[\s\S]*by the user\.\]\nSECOND[\s\S]*BRAVO$/,
      mine: /^FIRST\n\nSECOND$/,
      agents: /^\[T3 Code: 2 queued messages[\s\S]*ALPHA[\s\S]*BRAVO$/,
    }[choice];
    const left = {
      all: ["cancelled", "cancelled", "queued", "cancelled", "cancelled"],
      mine: ["cancelled", "queued", "queued", "cancelled", "queued"],
      agents: ["queued", "cancelled", "queued", "queued", "cancelled"],
    }[choice] as ReadonlyArray<"cancelled" | "queued">;
    const sent = { all: 3, mine: 3, agents: 4 }[choice];
    return Story.make({ name })(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "FIRST"),
        Thread.queue(t1, "ALPHA", fromLead),
        Thread.queue(t1, "EDITED"),
        Thread.queue(t1, "SECOND"),
        Thread.queue(t1, "BRAVO", fromLead),
      ),
      Story.when(Thread.holdForEdit(t1, 2)),
      ...(state === "running"
        ? [
            Story.when(Thread.sendTogether(t1, choice)),
            Story.call(Provider.steerTurn, { threadId: t1, text }),
            Story.succeed(Provider.steerTurn),
            Story.runs(t1, ["running", ...left]),
          ]
        : [
            Story.when(Thread.stop(t1)),
            Story.turnInterrupts(t1),
            Story.when(Thread.sendTogether(t1, choice)),
            Story.turnStarts(t1, text),
            Story.runs(t1, [
              "interrupted",
              ...left.map((status, index) =>
                index === sent
                  ? ("running" as const)
                  : status === "cancelled"
                    ? ("cancelled:held" as const)
                    : status,
              ),
            ]),
          ]),
    );
  });

  it.effect("sends the waiting messages as one also when a result waits before them", () => {
    const t1 = Thread.ref("queue-send-together-wake");
    return Story.make({
      name: "queue-send-together-wake",
      defaultModel: codexModel,
      providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
    })(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "provider-wake", {
          createdBy: "agent",
          creationSource: "provider",
          notification: {
            source: { kind: "background_task" },
            outcome: "updated",
            summary: "Background activity updated",
          },
        }),
        Thread.queue(t1, "FIRST", { modelSelection: claudeModel }),
        Thread.queue(t1, "SECOND", { modelSelection: claudeModel }),
      ),
      Story.emit(
        Provider.turnFailed(t1, {
          message: "Usage limit reached",
          class: "usage_limit",
          code: "usage_limit",
          resetInMs: 86_400_000,
        }),
      ),
      // The other model has no limit. The result keeps the first place and waits.
      Story.when(Thread.sendTogether(t1, "all")),
      Story.call(Provider.unloadThread, { threadId: t1 }),
      Story.succeed(Provider.unloadThread),
      Story.turnStarts(t1, /FIRST\n\nSECOND$/),
      Story.runs(t1, ["failed", "queued", "cancelled", "running"]),
    );
  });

  it.effect("keeps an open edit from an agent's write, and a saved one from a later save", () => {
    const t1 = Thread.ref("queue-edit-guards");
    return Story.make({ name: "queue-edit-guards" })(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "OLD")),
      Story.when(Thread.holdForEdit(t1, 0)),
      Story.when(Thread.editQueued(t1, 0, { text: "AGENT", unlessEdited: true })),
      Story.rejected("OrchestratorCommandRejectedError", /is editing this queued message/),
      Story.when(Thread.editQueued(t1, 0, { text: "PHONE" })),
      Story.rejected("OrchestratorCommandRejectedError", /open for editing on another device/),
      Story.when(Thread.editQueued(t1, 0, { text: "NEW", opened: "now" })),
      Story.when(Thread.editQueued(t1, 0, { text: "STALE", opened: "before" })),
      Story.rejected("OrchestratorCommandRejectedError", /was changed since it was opened/),
      Story.when(Thread.editQueued(t1, 0, { text: "AGENT", unlessEdited: true })),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "AGENT"),
    );
  });

  it.effect("keeps every waiting message when they are too long to go out as one", () => {
    const t1 = Thread.ref("queue-send-together-refused");
    const long = "x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 1);
    return Story.make({ name: "queue-send-together-refused" })(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, long), Thread.queue(t1, "SECOND")),
      Story.when(Thread.sendTogether(t1, "all")),
      Story.rejected("OrchestratorDispatchError", /too long/),
      Story.runs(t1, ["running", "queued", "queued"]),
      Story.when(Thread.sendTogether(t1, "agents")),
      Story.rejected("OrchestratorDispatchError", /No queued message/),
    );
  });

  it.effect("edits, re-targets provider/model, and removes queued runs", () => {
    const story = Story.make({
      name: "queue-edit-remove",
      defaultModel: claudeModel,
      providers: {
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex" },
        codex_alt: { driver: "codex" },
      },
    });
    const t1 = Thread.ref("queue-edit");
    const editedSelection = {
      ...altModel,
      options: [
        { id: "reasoningEffort", value: "medium" },
        { id: "fastMode", value: true },
      ],
    };
    return story(
      Story.when(Thread.create(t1, { modelSelection: claudeModel })),
      Story.when(Thread.send(t1, "active")),
      Story.call(story.providers.claude.startTurn, { threadId: t1, text: "active" }),
      Story.succeed(story.providers.claude.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(
        Thread.queue(t1, "original", { modelSelection: codexModel }),
        Thread.queue(t1, "to-remove", { modelSelection: codexModel }),
      ),

      Story.when(
        Thread.editQueued(t1, 0, {
          text: "edited prompt",
          modelSelection: editedSelection,
        }),
      ),
      Story.when(Thread.cancelQueued(t1, 1)),
      Story.projection(t1, (p) => {
        const edited = p.runs[1]!;
        const cancelled = p.runs[2]!;
        assert.deepEqual(edited.modelSelection, editedSelection);
        assert.equal(cancelled.status, "cancelled");
        assert.isFalse(
          p.visibleTurnItems.some(
            (row) => row.item.type === "user_message" && row.item.runId === cancelled.id,
          ),
        );
      }),

      Story.emit(Provider.turnCompleted(t1)),
      Story.call(story.providers.claude.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.claude.unloadThread),
      Story.call(story.providers.codex_alt.startTurn, {
        threadId: t1,
        text: /edited prompt/,
      }),
      Story.succeed(story.providers.codex_alt.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "completed", "cancelled"]),
    );
  });

  it.effect(
    "a question the agent does not wait on holds nothing up and stays until answered",
    () => {
      const story = Story.make({ name: "queue-open-question" });
      const t1 = Thread.ref("queue-open-question");
      const card = (p: Parameters<Parameters<typeof Story.projection>[1]>[0]) => ({
        request: p.runtimeRequests.find((request) => request.id === "ask")?.status,
        item: p.turnItems.find((item) => item.id === "item:ask")?.status,
        node: p.nodes.find((node) => node.runtimeRequestId === "ask")?.status,
      });
      const open = { request: "pending", item: "waiting", node: "waiting" } as const;
      return story(
        Story.runningTurn(t1, "first"),
        Story.when(
          Thread.askWithoutWaiting(t1, "ask", {
            question: "Which database?",
            options: [
              { label: "SQLite", description: "One file" },
              { label: "Postgres", description: "Postgres" },
            ],
          }),
        ),
        Story.when(Thread.queue(t1, "report from a subagent")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, "report from a subagent"),
        Story.projection(t1, (p) => assert.deepEqual(card(p), open)),

        Story.when(Thread.stop(t1)),
        Story.turnInterrupts(t1),
        Story.runs(t1, ["completed", "interrupted"]),
        Story.projection(t1, (p) => assert.deepEqual(card(p), open)),
        Story.when(Thread.settle(t1)),
        Story.rejected("OrchestratorDispatchError", /has an open question/),

        Story.when(Thread.respond(t1, "ask", { answers: { "0": "Postgres" } })),
        Story.turnStarts(
          t1,
          [
            "Postgres",
            "",
            "> Which database?",
            ">",
            "> Options: SQLite · Postgres",
            ">",
            "> Asked in item item:ask",
          ].join("\n"),
        ),
        Story.projection(t1, (p) =>
          assert.deepEqual(card(p), { request: "resolved", item: "completed", node: "completed" }),
        ),
      );
    },
  );

  it.effect("a card its agent took back waits nowhere, says why, and can be opened again", () => {
    const story = Story.make({ name: "queue-withdrawn-question" });
    const t1 = Thread.ref("queue-withdrawn-question");
    const card = (p: Parameters<Parameters<typeof Story.projection>[1]>[0]) => {
      const item = p.turnItems.find((candidate) => candidate.id === "item:ask");
      assert(item?.type === "user_input_request");
      return {
        item: item.status,
        reason: item.withdrawnReason,
        requests: p.runtimeRequests.map((request) => request.status),
        node: p.nodes.find((node) => node.id === item.nodeId)?.status,
      };
    };
    const reason = "The export was dropped.";
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask", { question: "Color?", options: [] })),
      Story.when(Thread.withdrawQuestion(t1, "ask", reason)),
      Story.projection(t1, (p) => {
        assert.deepEqual(card(p), {
          item: "cancelled",
          reason,
          requests: ["resolved"],
          node: "cancelled",
        });
        assert.lengthOf(p.messages, 1);
      }),
      // An answer that was on its way is refused, so the client keeps its words.
      Story.when(Thread.respond(t1, "ask", { answers: { "0": "Blue" } })),
      Story.rejected("OrchestratorDispatchError", /withdrew this question before your answer/),
      Story.when(Thread.withdrawQuestion(t1, "ask", "Again.")),
      Story.rejected("OrchestratorDispatchError", /closed already, without an answer/),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed"]),
      Story.when(Thread.settle(t1)),
      Story.call(story.providers.codex.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.codex.unloadThread),

      Story.when(Thread.reopenQuestion(t1, "ask")),
      Story.projection(t1, (p) => {
        const reopened = p.runtimeRequests.find((request) => request.status === "pending");
        assert.isDefined(reopened);
        assert.deepEqual(card(p), {
          item: "waiting",
          reason: undefined,
          requests: ["resolved", "pending"],
          node: "waiting",
        });
      }),
    );
  });

  it.effect("an answer that came first keeps its card, and its agent hears of it", () => {
    const story = Story.make({ name: "queue-withdrawn-late" });
    const t1 = Thread.ref("queue-withdrawn-late");
    const color = { question: "Color?", options: [] };
    const cards = (p: Parameters<Parameters<typeof Story.projection>[1]>[0]) =>
      p.turnItems.flatMap((item) =>
        item.type === "user_input_request"
          ? [`${item.requestId}: ${item.withdrawnReason ?? item.status}`]
          : [],
      );
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "old", color)),
      Story.when(
        Thread.askWithoutWaiting(t1, "ask", color, undefined, { requestId: "old", reason: "Why" }),
      ),
      Story.projection(t1, (p) => assert.deepEqual(cards(p), ["old: Why", "ask: waiting"])),
      Story.when(Thread.respond(t1, "ask", { answers: { "0": "Blue" }, afterTurn: true })),
      Story.when(Thread.withdrawQuestion(t1, "ask", "Overtaken.")),
      Story.rejected("OrchestratorDispatchError", /answered already/),
      // Nor does a new card appear beside the answered one.
      Story.when(
        Thread.askWithoutWaiting(t1, "new", color, undefined, { requestId: "ask", reason: "Why" }),
      ),
      Story.rejected("OrchestratorDispatchError", /answered already/),
      Story.projection(t1, (p) => assert.deepEqual(cards(p), ["old: Why", "ask: completed"])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /^Blue/),
    );
  });

  it.effect("an open card keeps its context and takes nothing from later messages", () => {
    const story = Story.make({ name: "queue-open-question-context" });
    const t1 = Thread.ref("queue-open-question-context");
    const context = [{ type: "markdown", markdown: "What I found" }] as const;
    const card = (p: Parameters<Parameters<typeof Story.projection>[1]>[0]) => {
      const item = p.turnItems.find((candidate) => candidate.id === "item:ask");
      assert(item?.type === "user_input_request");
      return item.context;
    };
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask", { question: "Color?", options: [] }, context)),
      Story.emit(Provider.assistantMessage(t1, "Going on with blue.")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => assert.deepEqual(card(p), context)),

      Story.when(Thread.send(t1, "Does red clash?")),
      Story.turnStarts(t1, "Does red clash?"),
      Story.emit(Provider.assistantMessage(t1, "No, only with green.")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => assert.deepEqual(card(p), context)),
    );
  });

  it.effect("a card its agent waits on shows what the agent sent right before it", () => {
    const story = Story.make({ name: "queue-blocking-question-context" });
    const t1 = Thread.ref("queue-blocking-question-context");
    const send = (id: string, message: string) =>
      Story.emit(
        Provider.turnItem(t1, {
          id,
          type: "dynamic_tool",
          status: "completed",
          toolName: "mcp__t3-code__send_to_user",
          input: { message },
          output: { sentMessage: message, message: "Shown to the user." },
        }),
      );
    const ask = (id: string, status: "waiting" | "completed") =>
      Story.emit(
        Provider.turnItem(t1, {
          id,
          type: "user_input_request",
          status,
          requestId: RuntimeRequestId.make(id),
          questions: [{ id: "0", header: "Color", question: "Color?", options: [] }],
        }),
      );
    const contextOf =
      (id: string) => (p: Parameters<Parameters<typeof Story.projection>[1]>[0]) => {
        const item = p.turnItems.find((candidate) => candidate.id === id);
        return item?.type === "user_input_request" ? item.context : undefined;
      };
    const shown = [{ type: "markdown", markdown: "The table" }] as const;
    return story(
      Story.runningTurn(t1, "first"),
      send("sent-early", "Not about the question"),
      Story.emit(Provider.assistantMessage(t1, "Now the colors.")),
      send("sent", "The table"),
      ask("ask-1", "waiting"),
      Story.projection(t1, (p) => assert.deepEqual(contextOf("ask-1")(p), shown)),
      // The adapter's own copy of the card has no context.
      ask("ask-1", "completed"),
      ask("ask-2", "waiting"),
      Story.projection(t1, (p) => {
        assert.deepEqual(contextOf("ask-1")(p), shown);
        assert.equal(contextOf("ask-2")(p), undefined);
      }),
    );
  });

  it.effect("an answer an agent gave to an open question is not recorded as the user's", () => {
    const story = Story.make({ name: "queue-open-question-agent" });
    const t1 = Thread.ref("queue-open-question-agent");
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask-agent", { question: "Color?", options: [] })),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(
        Thread.respond(t1, "ask-agent", {
          answers: { "0": "Blue" },
          createdBy: "agent",
          creationSource: "mcp",
        }),
      ),
      Story.turnStarts(t1, /not from the user[\s\S]*Blue/),
      Story.projection(t1, (p) => {
        const answer = p.messages.find((message) => message.id === "async-answer:ask-agent");
        assert.equal(answer?.createdBy, "agent");
        assert.equal(answer?.creationSource, "mcp");
      }),
    );
  });

  it.effect(
    "an agent's answer waits its turn while the asking agent waits on another question",
    () => {
      const story = Story.make({ name: "queue-open-question-blocked" });
      const t1 = Thread.ref("queue-open-question-blocked");
      return story(
        Story.runningTurn(t1, "first"),
        Story.when(Thread.askWithoutWaiting(t1, "ask-card", { question: "Color?", options: [] })),
        Story.emit(Provider.userInputRequest(t1, { id: "ask-blocking" })),
        Story.when(
          Thread.respond(t1, "ask-card", {
            answers: { "0": "Blue" },
            createdBy: "agent",
            creationSource: "mcp",
          }),
        ),
        Story.runs(t1, ["running", "queued"]),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, /Blue/),
      );
    },
  );

  it.effect("an answer sent for after the turn waits in the queue, in order", () => {
    const story = Story.make({ name: "queue-answer-after-turn" });
    const t1 = Thread.ref("queue-answer-after-turn");
    const question = { question: "Color?", options: [] };
    const answer = (id: string, text: string) =>
      Story.when(Thread.respond(t1, id, { answers: { "0": text }, afterTurn: true }));
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask-1", question)),
      Story.when(Thread.askWithoutWaiting(t1, "ask-2", question)),
      Story.when(Thread.queue(t1, "a message")),
      answer("ask-1", "Blue"),
      answer("ask-2", "Green"),
      Story.runs(t1, ["running", "queued", "queued", "queued"]),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "a message"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /Blue/),
      // Send now puts the one that still waits into the turn.
      Story.when(Thread.promoteQueued(t1)),
      Story.call(Provider.steerTurn, { threadId: t1 }),
      Story.succeed(Provider.steerTurn),
    );
  });

  it.effect("an answer sent for after the turn starts an idle agent at once", () => {
    const story = Story.make({ name: "queue-answer-idle" });
    const t1 = Thread.ref("queue-answer-idle");
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask", { question: "Color?", options: [] })),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.respond(t1, "ask", { answers: { "0": "Blue" }, afterTurn: true })),
      Story.turnStarts(t1, /Blue/),
    );
  });

  it.effect.each(["an answer", "a message"] as const)(
    "%s that waits is still there after a restart",
    (kind) => {
      const story = Story.make({ name: `queue-restart-${kind.slice(-6)}` });
      const t1 = Thread.ref(`queue-restart-${kind.slice(-6)}`);
      return story(
        Story.runningTurn(t1, "first"),
        Story.when(Thread.askWithoutWaiting(t1, "ask", { question: "Color?", options: [] })),
        Story.when(
          kind === "an answer"
            ? Thread.respond(t1, "ask", { answers: { "0": "Blue" }, afterTurn: true })
            : Thread.queue(t1, "Blue"),
        ),
        Story.reconcile("startup"),
        Story.turnStarts(t1, /Continue where you left off/),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.send(t1, "go on")),
        Story.turnStarts(t1, "go on"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, /Blue/),
      );
    },
  );

  it.effect("a removed answer opens its question again, and the next one is delivered", () => {
    const story = Story.make({ name: "queue-answer-taken-back" });
    const t1 = Thread.ref("queue-answer-taken-back");
    let reopened = "";
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.askWithoutWaiting(t1, "ask", { question: "Color?", options: [] })),
      Story.when(Thread.respond(t1, "ask", { answers: { "0": "Blue" }, afterTurn: true })),
      Story.when(Thread.cancelQueued(t1)),
      Story.runs(t1, ["running", "cancelled"]),
      Story.projection(t1, (p) => {
        const open = p.runtimeRequests.filter((request) => request.status === "pending");
        assert.lengthOf(open, 1);
        reopened = open[0]!.id;
        assert.isUndefined(open[0]!.answers);
        const card = p.turnItems.find((item) => item.type === "user_input_request");
        assert.equal(card?.status, "waiting");
        assert.isUndefined(card?.type === "user_input_request" ? card.questionAnswer : null);
      }),
      Story.when({
        ...Thread.respond(t1, "reopened", {}),
        // The question's new id is known only now.
        peerId: undefined,
        build: (ctx, tid) =>
          Thread.respond(t1, reopened, {
            answers: { "0": "Red" },
            afterTurn: true,
          }).build(ctx, tid, tid),
      }),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /^(?![\s\S]*Blue)[\s\S]*Red/),
    );
  });

  it.effect("a question asked and answered in one turn reaches the running agent", () => {
    const story = Story.make({ name: "queue-open-question-steer" });
    const t1 = Thread.ref("queue-open-question-steer");
    return story(
      Story.runningTurn(t1, "first"),
      Story.when(
        Thread.askWithoutWaiting(t1, "ask-live", { question: "Which color?", options: [] }),
      ),
      Story.when(Thread.respond(t1, "ask-live", { answers: { "0": "Blue" } })),
      Story.call(Provider.steerTurn, { threadId: t1, text: /Blue\n\n> Which color\?/ }),
      Story.succeed(Provider.steerTurn),
      Story.runs(t1, ["running"]),
    );
  });
});

describe("Spec: Waiting messages that go out as one when the agent is ready", () => {
  const fromLead = {
    createdBy: "agent",
    creationSource: "mcp",
    senderThreadId: Thread.ref("lead"),
  } as const;
  const waitsForTurnEnd = {
    codex: { driver: "codex", capabilities: { turns: { supportsActiveSteering: false } } },
  } as const;
  const parts = (...texts: ReadonlyArray<string>) =>
    new RegExp(
      `^\\[T3 Code: ${texts.length} queued messages that the user sent together[^\\n]*${texts
        .map(
          (text) => `\\n\\n\\[T3 Code: message (?:(?!\\n\\n\\[T3 Code: message)[\\s\\S])*${text}`,
        )
        .join("")}$`,
    );
  /** The same below what the agent missed, such as a message whose turn failed. */
  const afterHistory = (...texts: ReadonlyArray<string>) =>
    new RegExp(`\\n${parts(...texts).source.slice(1)}`);
  const ends = (threadId: ThreadId) => Story.emit(Provider.turnCompleted(threadId));
  const deliveries = (projection: OrchestrationV2ThreadProjection) =>
    projection.subagents.map((task) => task.completionDelivery?.state);
  /** A subagent's result waits behind `OWN_ONE`, with more of the person's and an agent's message. */
  const mixedQueue = (parent: ThreadId, child: ThreadId) => [
    Story.runningTurn(parent, "one"),
    Story.when(Thread.delegate(parent, "job", { as: child })),
    Story.turnStarts(child),
    ends(parent),
    Story.when(Thread.send(parent, "two")),
    Story.turnStarts(parent, "two"),
    Story.when(Thread.queue(parent, "OWN_ONE")),
    Story.advance("1 second"),
    Story.emit(Provider.assistantMessage(child, "RESULT")),
    ends(child),
    Story.advance("1 second"),
    Story.when(Thread.queue(parent, "FROM_LEAD", fromLead), Thread.queue(parent, "OWN_TWO")),
    Story.runs(parent, ["completed", "running", "queued", "queued", "queued", "queued"]),
  ];
  const mixedMessage = parts("by the user\\.\\]\\nOWN_ONE", "RESULT", "FROM_LEAD", "OWN_TWO");

  it.effect.each(["one-by-one", "mine"] as const)(
    "sends a person's messages %s, and agents' in their turn",
    (joinQueuedMessages) => {
      const t1 = Thread.ref(`join-own-${joinQueuedMessages}`);
      const agents = [
        Story.turnStarts(t1, /^\[T3 Code: 2 queued[\s\S]*ALPHA[\s\S]*BRAVO$/),
        ends(t1),
      ];
      return Story.make({
        name: `join-own-${joinQueuedMessages}`,
        settings: { joinQueuedMessages },
      })(
        Story.runningTurn(t1, "first"),
        Story.when(
          Thread.queue(t1, "ONE"),
          Thread.queue(t1, "ALPHA", fromLead),
          Thread.queue(t1, "BRAVO", fromLead),
          Thread.queue(t1, "DROPPED"),
          Thread.queue(t1, "TWO"),
          Thread.queue(t1, "THREE"),
        ),
        // Until the turn starts every row is its own.
        Story.when(Thread.cancelQueued(t1, 3)),
        Story.when(Thread.reorderQueued(t1, 4, 3)),
        Story.when(Thread.editQueued(t1, 0, { text: "EDITED" })),
        Story.runs(t1, ["running", "queued", "queued", "queued", "cancelled", "queued", "queued"]),
        ends(t1),
        ...(joinQueuedMessages === "mine"
          ? [
              Story.turnStarts(t1, "EDITED\n\nTHREE\n\nTWO"),
              Story.projection(t1, ({ runs, messages }) => {
                const running = runs.find((run) => run.status === "running");
                const carried = messages.find((message) => message.id === running?.userMessageId);
                assert.equal(carried?.createdBy, "user");
                assert.isUndefined(carried?.batchedMessageCount);
                assert.lengthOf(
                  runs.filter((run) => run.batchedIntoRunId === running?.id),
                  2,
                );
              }),
              ends(t1),
              ...agents,
            ]
          : [
              Story.turnStarts(t1, "EDITED"),
              ends(t1),
              ...agents,
              ...["THREE", "TWO"].flatMap((text) => [Story.turnStarts(t1, text), ends(t1)]),
            ]),
      );
    },
  );

  it.effect.each(["completed", "stopped", "refused"] as const)(
    "takes a subagent's result along with a person's messages in a turn that is %s",
    (end) => {
      const name = `join-all-${end}`;
      const [parent, child] = [Thread.ref(name), Thread.ref(`${name}-child`)];
      return Story.make({
        name,
        providers: waitsForTurnEnd,
        settings: { joinQueuedMessages: "all", batchQueuedAgentMessages: false },
      })(
        ...mixedQueue(parent, child),
        ends(parent),
        ...(end === "refused"
          ? [
              Story.call(Provider.startTurn, { threadId: parent, text: mixedMessage }),
              Story.fail(
                Provider.startTurn,
                Provider.startError("busy", { refusedBeforePrompt: true }),
              ),
              // The message that carried the turn failed; the others wait as they did.
              Story.runs(parent, [
                "completed",
                "completed",
                "queued:held",
                "queued:held",
                "queued:held",
                "failed",
              ]),
              Story.when(Thread.resumeQueue(parent)),
              Story.turnStarts(parent, afterHistory("OWN_ONE", "RESULT", "FROM_LEAD")),
              ends(parent),
            ]
          : [
              Story.turnStarts(parent, mixedMessage),
              Story.projection(parent, ({ runs, messages }) => {
                const running = runs.find((run) => run.status === "running");
                const carried = messages.find((message) => message.id === running?.userMessageId);
                assert.equal(carried?.createdBy, "user");
                assert.equal(carried?.batchedMessageCount, 4);
                assert.isUndefined(running?.workStartedAt);
              }),
              ...(end === "stopped"
                ? [Story.when(Thread.interrupt(parent)), Story.turnInterrupts(parent)]
                : [ends(parent)]),
            ]),
        // Stop also ends what a turn was to tell, as for a result that starts its own.
        Story.projection(parent, (projection) =>
          assert.deepEqual(deliveries(projection), [end === "stopped" ? "disposed" : "delivered"]),
        ),
        // Nothing comes a second time.
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect.each(["running", "not continued"] as const)(
    "a restart that cuts the joined turn while it is %s loses and repeats nothing",
    (state) => {
      const name = `join-all-restart-${state.replace(" ", "-")}`;
      const [parent, child] = [Thread.ref(name), Thread.ref(`${name}-child`)];
      return Story.make({
        name,
        providers: waitsForTurnEnd,
        settings: { joinQueuedMessages: "all" },
        continueThreadsAfterServerUpdate: state !== "not continued",
      })(
        ...mixedQueue(parent, child),
        ends(parent),
        Story.turnStarts(parent, mixedMessage),
        Story.reconcile("startup"),
        Story.turnStarts(parent, state === "running" ? /^Continue where you left off/ : /RESULT/),
        ends(parent),
        Story.projection(parent, (projection) =>
          assert.deepEqual(deliveries(projection), ["delivered"]),
        ),
        Story.advance("10 minutes"),
      );
    },
  );

  const HOUR_MS = 60 * 60_000;
  const limited = (threadId: ThreadId) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "Usage limit reached",
        class: "usage_limit",
        code: "usage_limit",
        resetInMs: 120 * HOUR_MS,
      }),
    );
  /** The login answers someone else's turn, so what waits behind its limit is tried. */
  const loginAnswers = (direct: ThreadId, text: string) => [
    Story.advance("1 hour"),
    ...(text === "hello"
      ? [Story.runningTurn(direct, text)]
      : [Story.when(Thread.send(direct, text)), Story.turnStarts(direct, text)]),
    Story.advance("1 second"),
    ends(direct),
    Story.advance("1 second"),
  ];
  /** Every message is a row of its own again, in its old place and with its own words. */
  const rows = (threadId: ThreadId, expected: Array<string | undefined>) =>
    Story.projection(threadId, (projection) => {
      const queue = queuedRunsInDeliveryOrder(projection).map((run) => {
        const message = projection.messages.find(({ id }) => id === run.userMessageId);
        assert.isUndefined(message?.batchedMessageCount);
        assert.isUndefined(run.batchedIntoRunId);
        return message?.delegatedCompletion === undefined ? message?.text : "a result";
      });
      assert.deepEqual(queue, expected);
    });
  const refusedOnce = (name: string) => {
    const [parent, child] = [Thread.ref(name), Thread.ref(`${name}-child`)];
    const direct = Thread.ref(`${name}-direct`);
    return {
      parent,
      direct,
      steps: [
        ...mixedQueue(parent, child),
        limited(parent),
        ...loginAnswers(direct, "hello"),
        Story.turnStarts(parent, mixedMessage),
        limited(parent),
      ],
    };
  };
  const ALL_ROWS = ["OWN_ONE", "a result", "FROM_LEAD", "OWN_TWO"];
  const onRefusal = {
    providers: waitsForTurnEnd,
    settings: { joinQueuedMessages: "all" },
  } as const;
  const delivered = (threadId: ThreadId, state: ReturnType<typeof deliveries>[number]) =>
    Story.projection(threadId, (projection) => assert.deepEqual(deliveries(projection), [state]));

  it.effect("a refused joined turn is single rows again, and joins anew each time", () => {
    const { parent, direct, steps } = refusedOnce("join-refused-twice");
    return Story.make({ name: "join-refused-twice", ...onRefusal })(
      ...steps,
      rows(parent, ALL_ROWS),
      delivered(parent, "claimed"),
      ...loginAnswers(direct, "again"),
      Story.turnStarts(parent, mixedMessage),
      limited(parent),
      rows(parent, ALL_ROWS),
      ...loginAnswers(direct, "once more"),
      Story.turnStarts(parent, mixedMessage),
      ends(parent),
      delivered(parent, "delivered"),
      Story.advance("10 minutes"),
    );
  });

  it.effect("a restart behind the limit leaves the helper's result its next try", () => {
    const { parent, direct, steps } = refusedOnce("join-refused-restart");
    return Story.make({ name: "join-refused-restart", ...onRefusal })(
      ...steps,
      ...loginAnswers(direct, "again"),
      Story.turnStarts(parent, mixedMessage),
      limited(parent),
      Story.reconcile("startup"),
      rows(parent, ALL_ROWS),
      // The person's own wait for them after a restart, as always.
      ...loginAnswers(direct, "once more"),
      Story.turnStarts(parent, /^\[T3 Code: 2 queued[\s\S]*RESULT[\s\S]*FROM_LEAD$/),
      ends(parent),
      delivered(parent, "delivered"),
      Story.when(Thread.resumeQueue(parent)),
      Story.turnStarts(parent, "OWN_ONE\n\nOWN_TWO"),
      ends(parent),
      Story.advance("10 minutes"),
    );
  });

  it.effect.each(["the call", "the answer", "the first event"] as const)(
    "a restart before %s puts single rows back, which wait for the person",
    (before) => {
      const name = `join-restart-${before.replaceAll(" ", "-")}`;
      const [parent, child] = [Thread.ref(name), Thread.ref(`${name}-child`)];
      return Story.make({ name, ...onRefusal })(
        ...mixedQueue(parent, child),
        ends(parent),
        Story.call(Provider.startTurn, { threadId: parent, text: mixedMessage }),
        ...(before === "the first event" ? [Story.succeed(Provider.startTurn)] : []),
        ...(before === "the call"
          ? [Story.reconcile("shutdown", { abortInFlightCalls: true })]
          : []),
        Story.reconcile("startup", { abortInFlightCalls: true }),
        rows(parent, ALL_ROWS),
        delivered(parent, "claimed"),
        Story.runs(parent, [
          "completed",
          "completed",
          "queued:held",
          "queued:held",
          "queued:held",
          "queued:held",
        ]),
        Story.when(Thread.resumeQueue(parent)),
        Story.turnStarts(parent, mixedMessage),
        ends(parent),
        delivered(parent, "delivered"),
        Story.advance("10 minutes"),
      );
    },
  );

  const restarts = { abortInFlightCalls: true };
  it.effect.each(["Stop that keeps helpers", "Stop", "an interrupt", "a refusal"] as const)(
    "%s ends a second start like a first one",
    (end) => {
      const name = `join-second-${end.toLowerCase().replaceAll(" ", "-")}`;
      const { parent, direct, steps } = refusedOnce(name);
      // Stop without the helpers drops the results they owe, also those in a row of their own.
      const dropsResults = end === "Stop";
      return Story.make({ name, ...onRefusal })(
        ...steps,
        ...loginAnswers(direct, "again"),
        Story.call(Provider.startTurn, { threadId: parent, text: mixedMessage }),
        end === "a refusal"
          ? Story.fail(
              Provider.startTurn,
              Provider.startError("busy", { refusedBeforePrompt: true }),
            )
          : Story.when(
              end === "an interrupt"
                ? Thread.interrupt(parent)
                : Thread.stop(parent, { keepHelpers: !dropsResults }),
            ),
        ...(end === "an interrupt"
          ? []
          : [
              rows(parent, dropsResults ? ["OWN_ONE", "FROM_LEAD"] : ALL_ROWS.slice(0, 3)),
              delivered(parent, dropsResults ? "disposed" : "claimed"),
              Story.when(Thread.resumeQueue(parent)),
            ]),
        Story.turnStarts(
          parent,
          dropsResults
            ? afterHistory("OWN_ONE", "FROM_LEAD")
            : afterHistory("OWN_ONE", "RESULT", "FROM_LEAD"),
        ),
        ends(parent),
        delivered(parent, dropsResults ? "disposed" : "delivered"),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect.each(["the call", "the answer", "the first event"] as const)(
    "a restart before %s of a second start puts every row back",
    (before) => {
      const name = `join-second-${before.replaceAll(" ", "-")}`;
      const { parent, direct, steps } = refusedOnce(name);
      return Story.make({ name, ...onRefusal })(
        ...steps,
        ...loginAnswers(direct, "again"),
        Story.call(Provider.startTurn, { threadId: parent, text: mixedMessage }),
        ...(before === "the first event" ? [Story.succeed(Provider.startTurn)] : []),
        ...(before === "the call" ? [Story.reconcile("shutdown", restarts)] : []),
        Story.reconcile("startup", restarts),
        rows(parent, ALL_ROWS),
        delivered(parent, "claimed"),
        // Behind the limit the login's next answer sends what is not the person's, as always.
        ...loginAnswers(direct, "once more"),
        Story.turnStarts(parent, /^\[T3 Code: 2 queued[\s\S]*RESULT[\s\S]*FROM_LEAD$/),
        ends(parent),
        delivered(parent, "delivered"),
        Story.when(Thread.resumeQueue(parent)),
        Story.turnStarts(parent, "OWN_ONE\n\nOWN_TWO"),
        ends(parent),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect.each(["ends", "is stopped", "is restarted"] as const)(
    "a joined turn the agent got after a refusal stays joined when it is steered and %s",
    (end) => {
      const { parent, direct, steps } = refusedOnce(`join-steered-${end.slice(-7)}`);
      const nothingWaits = Story.projection(parent, ({ runs }) =>
        assert.isEmpty(runs.filter((run) => run.status === "queued")),
      );
      return Story.make({ name: `join-steered-${end.slice(-7)}`, ...onRefusal })(
        ...steps,
        ...loginAnswers(direct, "again"),
        Story.turnStarts(parent, mixedMessage),
        Story.when(Thread.restart(parent, "STEER")),
        Story.turnInterrupts(parent),
        delivered(parent, "delivered"),
        Story.call(Provider.startTurn, { threadId: parent, text: /STEER$/ }),
        ...(end === "ends"
          ? [
              Story.succeed(Provider.startTurn),
              Story.emit(Provider.turnRunning(parent)),
              ends(parent),
            ]
          : end === "is stopped"
            ? [Story.when(Thread.stop(parent, { keepHelpers: true }))]
            : [Story.reconcile("startup", restarts)]),
        nothingWaits,
        delivered(parent, "delivered"),
        Story.advance("10 minutes"),
        nothingWaits,
      );
    },
  );

  it.effect.each(["remove", "edit"] as const)(
    "%s of a person's message after a refused start leaves the helper's result alone",
    (change) => {
      const { parent, direct, steps } = refusedOnce(`join-refused-${change}`);
      return Story.make({ name: `join-refused-${change}`, ...onRefusal })(
        ...steps,
        Story.when(
          change === "remove"
            ? Thread.cancelQueued(parent, 3)
            : Thread.editQueued(parent, 3, { text: "CORRECTED" }),
        ),
        delivered(parent, "claimed"),
        ...loginAnswers(direct, "again"),
        Story.turnStarts(
          parent,
          change === "remove"
            ? parts("OWN_ONE", "RESULT", "FROM_LEAD")
            : parts("OWN_ONE", "RESULT", "FROM_LEAD", "CORRECTED"),
        ),
        ends(parent),
        delivered(parent, "delivered"),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect("removing a helper's result after a refused start never sends it again", () => {
    const { parent, direct, steps } = refusedOnce("join-refused-drop");
    return Story.make({ name: "join-refused-drop", ...onRefusal })(
      ...steps,
      Story.when(Thread.cancelQueued(parent, 1)),
      delivered(parent, "disposed"),
      ...loginAnswers(direct, "again"),
      Story.turnStarts(parent, parts("OWN_ONE", "FROM_LEAD", "OWN_TWO")),
      ends(parent),
      Story.advance("10 minutes"),
    );
  });

  it.effect.each(["interrupt", "stop"] as const)(
    "%s before the agent has the joined turn ends only the message that carried it",
    (how) => {
      const [parent, child] = [Thread.ref(`join-${how}-early`), Thread.ref(`join-${how}-child`)];
      return Story.make({ name: `join-${how}-early`, ...onRefusal })(
        ...mixedQueue(parent, child),
        ends(parent),
        Story.call(Provider.startTurn, { threadId: parent, text: mixedMessage }),
        ...(how === "interrupt"
          ? [Story.when(Thread.interrupt(parent))]
          : [
              // The Stop button: helpers' results still come.
              Story.when(Thread.stop(parent, { keepHelpers: true })),
              rows(parent, ["OWN_ONE", "a result", "FROM_LEAD"]),
              delivered(parent, "claimed"),
              Story.when(Thread.resumeQueue(parent)),
            ]),
        Story.turnStarts(parent, afterHistory("OWN_ONE", "RESULT", "FROM_LEAD")),
        Story.projection(parent, ({ runs, turnItems }) => {
          const stopped = runs.find((run) => run.status === "interrupted");
          const shown = turnItems.find(
            (item) => item.type === "user_message" && item.runId === stopped?.id,
          );
          assert.equal(shown?.type === "user_message" ? shown.text : undefined, "OWN_TWO");
        }),
        ends(parent),
        delivered(parent, "delivered"),
      );
    },
  );

  it.effect("a paused queue goes out as one when the person resumes it", () => {
    const t1 = Thread.ref("join-resume");
    return Story.make({ name: "join-resume", settings: { joinQueuedMessages: "all" } })(
      Story.runningTurn(t1, "first"),
      Story.when(Thread.queue(t1, "ONE"), Thread.queue(t1, "ALPHA", fromLead)),
      Story.when(Thread.stop(t1)),
      Story.turnInterrupts(t1),
      Story.runs(t1, ["interrupted", "queued:held", "queued:held"]),
      Story.when(Thread.resumeQueue(t1)),
      Story.turnStarts(t1, parts("ONE", "ALPHA")),
      ends(t1),
    );
  });

  it.effect("keeps back what is being edited, with the person's later ones", () => {
    const t1 = Thread.ref("join-edit");
    return Story.make({ name: "join-edit", settings: { joinQueuedMessages: "all" } })(
      Story.runningTurn(t1, "first"),
      Story.when(
        Thread.queue(t1, "ONE"),
        Thread.queue(t1, "EDITED"),
        Thread.queue(t1, "ALPHA", fromLead),
        Thread.queue(t1, "LATER"),
      ),
      Story.when(Thread.holdForEdit(t1, 1)),
      ends(t1),
      Story.turnStarts(t1, parts("ONE", "ALPHA")),
      ends(t1),
      Story.when(Thread.holdForEdit(t1, 0, false)),
      Story.turnStarts(t1, "EDITED\n\nLATER"),
      ends(t1),
    );
  });

  it.effect.each(["mine", "all"] as const)(
    "a message that needs its own turn parts the joined ones in order (%s)",
    (joinQueuedMessages) => {
      const t1 = Thread.ref(`join-parted-${joinQueuedMessages}`);
      const other = { instanceId: ProviderInstanceId.make("codex"), model: "other-model" };
      return Story.make({
        name: `join-parted-${joinQueuedMessages}`,
        settings: { joinQueuedMessages },
      })(
        Story.runningTurn(t1, "first"),
        Story.when(
          Thread.queue(t1, "ONE"),
          Thread.queue(t1, "TWO"),
          Thread.queue(t1, "/compact"),
          Thread.queue(t1, "THREE"),
          Thread.queue(t1, "FOUR"),
          Thread.queue(t1, "FIVE", { modelSelection: other }),
        ),
        ends(t1),
        Story.turnStarts(t1, "ONE\n\nTWO"),
        ends(t1),
        Story.call(Provider.compactThread, { threadId: t1, text: "/compact" }),
        Story.succeed(Provider.compactThread),
        Story.emit(Provider.turnRunning(t1)),
        ends(t1),
        Story.turnStarts(t1, "THREE\n\nFOUR"),
        ends(t1),
        Story.turnStarts(t1, "FIVE", { model: "other-model" }),
      );
    },
  );

  it.effect("each subagent's result keeps its own place, also behind a command", () => {
    const [parent, one, two] = ["", "-one", "-two"].map((end) => Thread.ref(`join-places${end}`));
    const helper = (child: ThreadId) => [
      Story.when(Thread.delegate(parent!, `job ${child}`, { as: child })),
      Story.turnStarts(child),
    ];
    const reports = (child: ThreadId, text: string) => [
      Story.advance("1 second"),
      Story.emit(Provider.assistantMessage(child, text)),
      ends(child),
      Story.advance("1 second"),
    ];
    return Story.make({
      name: "join-places",
      providers: waitsForTurnEnd,
      settings: { joinQueuedMessages: "all" },
    })(
      Story.runningTurn(parent!, "first"),
      ...helper(one!),
      ends(parent!),
      Story.when(Thread.send(parent!, "second")),
      Story.turnStarts(parent!, "second"),
      ...helper(two!),
      ends(parent!),
      Story.when(Thread.send(parent!, "third")),
      Story.turnStarts(parent!, "third"),
      Story.when(Thread.queue(parent!, "OWN_ONE")),
      ...reports(one!, "RESULT_ONE"),
      Story.when(Thread.queue(parent!, "OWN_TWO"), Thread.queue(parent!, "/compact")),
      ...reports(two!, "RESULT_TWO"),
      Story.when(Thread.queue(parent!, "OWN_THREE")),
      ends(parent!),
      Story.turnStarts(parent!, parts("OWN_ONE", "RESULT_ONE", "OWN_TWO")),
      ends(parent!),
      Story.call(Provider.compactThread, { threadId: parent!, text: "/compact" }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(parent!)),
      ends(parent!),
      Story.turnStarts(parent!, parts("RESULT_TWO", "OWN_THREE")),
      ends(parent!),
      Story.advance("10 minutes"),
    );
  });

  it.effect("sends what fits now and the rest in the next turn", () => {
    const t1 = Thread.ref("join-too-long");
    const long = (letter: string) => letter.repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS / 2 - 100);
    return Story.make({ name: "join-too-long", settings: { joinQueuedMessages: "mine" } })(
      Story.runningTurn(t1, "first"),
      ...["a", "b", "c", "d", "e"].map((letter) => Story.when(Thread.queue(t1, long(letter)))),
      ends(t1),
      Story.turnStarts(t1, `${long("a")}\n\n${long("b")}`),
      ends(t1),
      Story.turnStarts(t1, `${long("c")}\n\n${long("d")}`),
      ends(t1),
      Story.turnStarts(t1, long("e")),
      ends(t1),
    );
  });
});

describe("Spec: Threads behind a usage limit", () => {
  const DAY_MS = 24 * 60 * 60_000;
  const fromAgent = { createdBy: "agent", creationSource: "mcp" } as const;
  const resumes = /Continue where you left off/;
  const limited = (threadId: ThreadId, resetInMs?: number) =>
    Story.emit(
      Provider.turnFailed(threadId, {
        message: "Usage limit reached",
        class: "usage_limit",
        code: "usage_limit",
        ...(resetInMs === undefined ? {} : { resetInMs }),
      }),
    );
  const stopsOnLimit = (threadId: ThreadId) => [
    Story.runningTurn(threadId, "work"),
    limited(threadId, 5 * DAY_MS),
    Story.when(Thread.armLimitResume(threadId)),
  ];
  /** Someone's own turn on the login gets an answer after the limits above. */
  const loginAnswers = (threadId: ThreadId, text = "hello") => [
    Story.advance("1 second"),
    ...(text === "hello"
      ? [Story.runningTurn(threadId, text)]
      : [Story.when(Thread.send(threadId, text)), Story.turnStarts(threadId, text)]),
    Story.advance("1 second"),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.advance("1 second"),
  ];
  const finishes = (threadId: ThreadId) => [
    Story.advance("1 second"),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.advance("1 second"),
  ];
  /** What a person sees in the thread: every row that is not hidden, by its text. */
  const reads = (threadId: ThreadId, expected: ReadonlyArray<string>) =>
    Story.projection(threadId, ({ visibleTurnItems }) =>
      assert.deepEqual(
        visibleTurnItems.flatMap(({ item }) =>
          item.type === "user_message" || item.type === "assistant_message"
            ? item.text === ""
              ? []
              : [item.text]
            : item.type === "error"
              ? [item.failure.message]
              : [],
        ),
        expected,
      ),
    );

  // The driver only names the provider here: every one of them goes through the same shared code.
  it.effect.each(["codex", "claudeAgent", "cursor", "opencode", "antigravity"] as const)(
    "a later answer on a %s login starts what its limit held, and nothing else",
    (driver) => {
      const model = { instanceId: ProviderInstanceId.make(driver), model: "model" };
      const ref = (name: string) => Thread.ref(`limit-${name}-${driver}`);
      const [queued, armed, stopped] = [ref("a-queued"), ref("b-armed"), ref("c-stopped")];
      const [snoozed, asleep, paused] = [ref("snoozed"), ref("asleep"), ref("paused")];
      const settled = ref("settled");
      return Story.make({
        name: `limit-recovery-${driver}`,
        defaultModel: model,
        providers: { [driver]: { driver } },
      })(
        ...[queued, armed, stopped, snoozed, asleep, paused, settled].flatMap((threadId) =>
          Story.runningTurn(threadId, "work"),
        ),
        ...[queued, asleep, paused].map((threadId) =>
          Story.when(Thread.queue(threadId, "REPORT", fromAgent)),
        ),
        // Some providers name no reset. The queue waits behind those limits too.
        limited(queued),
        ...[armed, stopped, snoozed, asleep, paused, settled].map((threadId) =>
          limited(threadId, 5 * DAY_MS),
        ),
        Story.when(Thread.armLimitResume(armed)),
        Story.when(Thread.armLimitResume(snoozed)),
        Story.when(Thread.snooze(snoozed, 600)),
        Story.when(Thread.armLimitResume(asleep, { autoResume: false, snooze: true })),
        Story.when(Thread.stop(paused)),
        Story.when(Thread.armLimitResume(settled)),
        Story.when(Thread.settle(settled)),
        Story.advance("1 hour"),
        Story.runs(queued, ["failed", "queued"]),
        ...loginAnswers(ref("direct")),
        Story.turnStarts(queued, /REPORT$/),
        // One at a time: the next thread waits for the first one's answer.
        Story.advance("10 minutes"),
        Story.runs(armed, ["failed"]),
        ...finishes(queued),
        Story.turnStarts(armed, resumes),
        ...finishes(armed),
        Story.runs(stopped, ["failed"]),
        Story.runs(snoozed, ["failed"]),
        Story.runs(asleep, ["failed", "queued"]),
        Story.runs(paused, ["failed", "queued:held"]),
        Story.runs(settled, ["failed"]),
      );
    },
  );

  it.effect.each([
    { refusal: "with a later reset", resetInMs: 9 * DAY_MS },
    { refusal: "without a reset", resetInMs: undefined },
  ])("a refused early resume $refusal leaves the thread as it was", ({ resetInMs }) => {
    const [first, second, archived] = [1, 2, 3].map((n) => Thread.ref(`limit-refused-${n}`)) as [
      ThreadId,
      ThreadId,
      ThreadId,
    ];
    const direct = Thread.ref("limit-refused-direct");
    const asBefore = [
      Story.runs(first, ["failed", "cancelled"]),
      reads(first, ["work", "Usage limit reached"]),
      Story.shell(first, (shell) => {
        assert.equal(shell.status, "failed");
        assert.equal(shell.lastErrorClass, "usage_limit");
        assert.equal(shell.usageLimitResetAt, shell.limitRecovery?.resetAt);
      }),
      Story.runs(second, ["failed"]),
    ];
    return Story.make({ name: `limit-refused-${resetInMs ?? "undated"}` })(
      ...[first, second, archived].flatMap(stopsOnLimit),
      ...loginAnswers(direct),
      Story.turnStarts(first, resumes),
      // Claude writes its limit as a reply.
      Story.emit(Provider.assistantMessage(first, "You've hit your weekly limit · resets 7am")),
      // OpenCode and Muse store it as the session's error, in words of its own.
      Story.emit(Provider.sessionError(first, "Quota exceeded, wait 3 hours")),
      limited(first, resetInMs),
      ...asBefore,
      Story.when(Thread.archive(archived)),
      // The next answer comes too soon after the refusal to try again.
      ...loginAnswers(direct, "again"),
      ...asBefore,
      Story.advance("10 minutes"),
      ...loginAnswers(direct, "and again"),
      Story.turnStarts(first, resumes),
      limited(first, resetInMs),
      // Nothing answers any more, so the reset the user asked for still counts.
      Story.advance("6 days"),
      Story.turnStarts(first, resumes),
      Story.turnStarts(second, resumes),
      Story.emit(Provider.turnCompleted(first)),
      Story.emit(Provider.turnCompleted(second)),
      reads(first, ["work", "Usage limit reached", "Continue where you left off."]),
      Story.runs(archived, ["failed"]),
    );
  });

  it.effect("starts no further thread behind one that stays silent, until the next answer", () => {
    const [first, second] = [Thread.ref("limit-silent-1"), Thread.ref("limit-silent-2")];
    const direct = Thread.ref("limit-silent-direct");
    return Story.make({ name: "limit-silent" })(
      ...[first, second].flatMap(stopsOnLimit),
      ...loginAnswers(direct),
      Story.turnStarts(first, resumes),
      Story.advance("10 minutes"),
      Story.runs(second, ["failed"]),
      ...loginAnswers(direct, "again"),
      Story.turnStarts(second, resumes),
      Story.emit(Provider.turnCompleted(second)),
      Story.emit(Provider.turnCompleted(first)),
    );
  });

  it.effect("puts a refused report back in the queue, and a person's message goes first", () => {
    const t1 = Thread.ref("limit-queue-refused");
    const direct = Thread.ref("limit-queue-refused-direct");
    return Story.make({ name: "limit-queue-refused" })(
      Story.runningTurn(t1, "work"),
      Story.when(Thread.queue(t1, "REPORT", fromAgent)),
      limited(t1, 5 * DAY_MS),
      ...loginAnswers(direct),
      Story.turnStarts(t1, /REPORT$/),
      limited(t1, 5 * DAY_MS),
      Story.runs(t1, ["failed", "queued"]),
      reads(t1, ["work", "Usage limit reached"]),
      Story.advance("10 minutes"),
      ...loginAnswers(direct, "again"),
      Story.turnStarts(t1, /REPORT$/),
      Story.when(Thread.queue(t1, "MINE")),
      limited(t1, 5 * DAY_MS),
      // Without the try it would have started at once.
      Story.turnStarts(t1, "MINE"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
      reads(t1, ["work", "Usage limit reached", "MINE", "REPORT"]),
    );
  });

  it.effect("puts a refused turn with several results back whole, and delivers each once", () => {
    const [t1, first, second] = [
      Thread.ref("limit-joined"),
      Thread.ref("limit-joined-first"),
      Thread.ref("limit-joined-second"),
    ];
    const direct = Thread.ref("limit-joined-direct");
    const joined = /RESULT_ONE[\s\S]*RESULT_TWO[\s\S]*REPORT$/;
    return Story.make({
      name: "limit-joined",
      providers: {
        codex: { driver: "codex", capabilities: { turns: { supportsActiveSteering: false } } },
      },
    })(
      Story.runningTurn(t1, "one"),
      Story.when(Thread.delegate(t1, "first job", { as: first })),
      Story.turnStarts(first),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.send(t1, "two")),
      Story.turnStarts(t1, "two"),
      Story.when(Thread.delegate(t1, "second job", { as: second })),
      Story.turnStarts(second),
      Story.emit(Provider.assistantMessage(first, "RESULT_ONE")),
      Story.emit(Provider.turnCompleted(first)),
      Story.emit(Provider.assistantMessage(second, "RESULT_TWO")),
      Story.emit(Provider.turnCompleted(second)),
      Story.when(Thread.queue(t1, "REPORT", { ...fromAgent, senderThreadId: direct })),
      limited(t1, 5 * DAY_MS),
      ...loginAnswers(direct),
      Story.turnStarts(t1, joined),
      limited(t1, 5 * DAY_MS),
      Story.advance("10 minutes"),
      // Reading one of them now cannot take it, or the others, out of the waiting text.
      Story.when(Thread.acknowledgeDelegated(t1, second)),
      ...loginAnswers(direct, "again"),
      Story.turnStarts(t1, joined),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (projection) => {
        assert.deepEqual(
          projection.subagents.map((task) => task.completionDelivery?.state),
          ["delivered", "acknowledged"],
        );
      }),
    );
  });

  const ordinary = { keepOnSettle: true } as const;

  it.effect("starts a held message behind a limit whose reset is days old", () => {
    const t1 = Thread.ref("limit-old-reset");
    return Story.make({ name: "limit-old-reset" })(
      Story.runningTurn(t1, "work"),
      limited(t1, DAY_MS),
      Story.advance("4 days"),
      Story.when(Thread.later(t1, "REPORT", ordinary)),
      Story.runs(t1, ["failed", "queued:held"]),
      Story.advance("5 minutes"),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("tries a held message again and again behind an old limit without a reset", () => {
    const t1 = Thread.ref("limit-undated");
    return Story.make({ name: "limit-undated" })(
      Story.runningTurn(t1, "work"),
      limited(t1),
      Story.advance("8 days"),
      Story.when(Thread.later(t1, "REPORT", ordinary)),
      Story.advance("5 minutes"),
      Story.turnStarts(t1, /REPORT$/),
      limited(t1),
      Story.runs(t1, ["failed", "queued"]),
      Story.advance("1 hour"),
      Story.turnStarts(t1, /REPORT$/),
      limited(t1),
      Story.runs(t1, ["failed", "queued"]),
      Story.advance("6 hours"),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect.each(
    (["a person's message", "a helper's result"] as const).flatMap((what) =>
      (["the call", "the answer", "the first event"] as const).map((before) => ({ what, before })),
    ),
  )("$what whose second try a restart cuts before $before goes out once", ({ what, before }) => {
    const name = `limit-cut-${what.slice(-6)}-${before.slice(4)}`.replaceAll(" ", "-");
    const [t1, child, direct] = ["", "-child", "-direct"].map((end) => Thread.ref(name + end));
    const own = what === "a person's message";
    const text = own ? "MINE" : /RESULT/;
    const answers = (word: string) => [Story.advance("1 hour"), ...loginAnswers(direct!, word)];
    const restarts = { abortInFlightCalls: true };
    return Story.make({
      name,
      providers: {
        codex: { driver: "codex", capabilities: { turns: { supportsActiveSteering: false } } },
      },
    })(
      Story.runningTurn(t1!, "work"),
      ...(own
        ? [Story.when(Thread.queue(t1!, "MINE"), Thread.queue(t1!, "REPORT", fromAgent))]
        : [
            Story.when(Thread.delegate(t1!, "job", { as: child! })),
            Story.turnStarts(child!),
            ...finishes(t1!),
            Story.when(Thread.send(t1!, "more")),
            Story.turnStarts(t1!, "more"),
            Story.emit(Provider.assistantMessage(child!, "RESULT")),
            ...finishes(child!),
          ]),
      limited(t1!, 5 * DAY_MS),
      ...answers("hello"),
      Story.turnStarts(t1!, text),
      limited(t1!, 5 * DAY_MS),
      ...answers("again"),
      Story.call(Provider.startTurn, { threadId: t1!, text }),
      ...(before === "the first event" ? [Story.succeed(Provider.startTurn)] : []),
      ...(before === "the call" ? [Story.reconcile("shutdown", restarts)] : []),
      Story.reconcile("startup", restarts),
      ...(own ? [Story.runs(t1!, ["failed", "queued:held", "queued"])] : []),
      ...answers("once more"),
      Story.turnStarts(t1!, own ? /REPORT$/ : text),
      ...finishes(t1!),
      ...(own
        ? [Story.when(Thread.resumeQueue(t1!)), Story.turnStarts(t1!, "MINE"), ...finishes(t1!)]
        : []),
      Story.advance("10 minutes"),
    );
  });

  it.effect("a delegated task whose second try a restart cuts is sent again", () => {
    const [t1, child] = [Thread.ref("limit-cut-task"), Thread.ref("limit-cut-task-child")];
    return Story.make({ name: "limit-cut-task" })(
      Story.runningTurn(t1, "work"),
      Story.when(Thread.delegate(t1, "job", { as: child })),
      Story.turnStarts(child),
      ...finishes(t1),
      limited(child, 5 * DAY_MS),
      Story.advance("1 hour"),
      ...loginAnswers(Thread.ref("limit-cut-task-direct")),
      Story.call(Provider.startTurn, { threadId: child }),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.turnStarts(child, /job/),
      ...finishes(child),
      Story.runs(child, ["completed"]),
      Story.turnStarts(t1, /^Delegated task/),
      ...finishes(t1),
      Story.advance("10 minutes"),
    );
  });

  it.effect("a turn the agent had does not wait again when a restart cuts its steer", () => {
    const t1 = Thread.ref("cut-steer");
    return Story.make({ name: "cut-steer" })(
      Story.runningTurn(t1, "work"),
      Story.when(Thread.restart(t1, "STEER")),
      Story.turnInterrupts(t1),
      Story.call(Provider.startTurn, { threadId: t1, text: "STEER" }),
      Story.reconcile("startup", { abortInFlightCalls: true }),
      Story.runs(t1, ["cancelled"]),
    );
  });

  it.effect("queues instead of holding while a limit's reset is still ahead", () => {
    const [t1, child] = [Thread.ref("limit-ahead"), Thread.ref("limit-ahead-child")];
    const second = Thread.ref("limit-ahead-second");
    return Story.make({ name: "limit-ahead" })(
      Story.runningTurn(t1, "work"),
      ...[child, second].flatMap((thread) => [
        Story.when(Thread.delegate(t1, "job", { as: thread })),
        Story.turnStarts(thread),
      ]),
      limited(t1, DAY_MS),
      Story.emit(Provider.assistantMessage(child, "RESULT")),
      Story.emit(Provider.turnCompleted(child)),
      Story.when(Thread.later(t1, "REPORT", ordinary)),
      Story.runs(t1, ["failed", "queued", "queued"]),
      // Nobody was there at the reset, nor for days after it.
      Story.advance("4 days"),
      Story.turnStarts(t1, /RESULT[\s\S]*REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("runs a person's messages instead of losing them to an early resume", () => {
    const t1 = Thread.ref("limit-user-queue");
    const direct = Thread.ref("limit-user-queue-direct");
    return Story.make({ name: "limit-user-queue" })(
      Story.runningTurn(t1, "work"),
      Story.when(Thread.queue(t1, "BEFORE")),
      limited(t1, 5 * DAY_MS),
      Story.when(Thread.armLimitResume(t1)),
      ...loginAnswers(direct),
      Story.turnStarts(t1, resumes),
      Story.when(Thread.queue(t1, "DURING")),
      limited(t1, 5 * DAY_MS),
      Story.turnStarts(t1, "DURING"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "BEFORE"),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts a person's steer at once when the try was refused before reading it", () => {
    const t1 = Thread.ref("limit-steered-try");
    return Story.make({ name: "limit-steered-try" })(
      ...stopsOnLimit(t1),
      ...loginAnswers(Thread.ref("limit-steered-try-direct")),
      Story.turnStarts(t1, resumes),
      Story.when(Thread.steer(t1, "MINE")),
      Story.call(Provider.steerTurn, { threadId: t1 }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.steerUpdated(t1, { status: "pending" })),
      limited(t1, 5 * DAY_MS),
      Story.turnStarts(t1, "MINE"),
      Story.emit(Provider.turnCompleted(t1)),
      reads(t1, ["work", "Usage limit reached", "MINE"]),
    );
  });

  it.effect("a try that did work and then hit the limit resumes at the new reset", () => {
    const t1 = Thread.ref("limit-worked");
    return Story.make({ name: "limit-worked" })(
      ...stopsOnLimit(t1),
      ...loginAnswers(Thread.ref("limit-worked-direct")),
      Story.turnStarts(t1, resumes),
      Story.emit(Provider.commandItem(t1, { id: "ls", command: "ls", status: "completed" })),
      limited(t1, 9 * DAY_MS),
      Story.runs(t1, ["failed", "failed"]),
      Story.advance("8 days"),
      Story.advance("2 days"),
      Story.turnStarts(t1, resumes),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts a report that comes due only after the login's answer", () => {
    const t1 = Thread.ref("limit-due-later");
    return Story.make({ name: "limit-due-later" })(
      Story.runningTurn(t1, "work"),
      limited(t1, 5 * DAY_MS),
      Story.when(Thread.later(t1, "REPORT")),
      ...loginAnswers(Thread.ref("limit-due-later-direct")),
      Story.runs(t1, ["failed", "queued:held"]),
      Story.advance("5 minutes"),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts a waiting report once the reset has passed, and Send now works again", () => {
    const [t1, mine] = [Thread.ref("limit-reset"), Thread.ref("limit-reset-mine")];
    return Story.make({ name: "limit-reset" })(
      Story.runningTurn(t1, "work"),
      Story.runningTurn(mine, "work"),
      Story.when(Thread.queue(t1, "REPORT", fromAgent), Thread.queue(mine, "MINE")),
      limited(t1, DAY_MS),
      limited(mine, DAY_MS),
      Story.advance("25 hours"),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.startQueued(mine)),
      Story.turnStarts(mine, "MINE"),
      Story.emit(Provider.turnCompleted(mine)),
    );
  });

  it.effect("loses no report to a reset that was already past, or that did not hold", () => {
    const [stale, wrong] = [Thread.ref("limit-stale-reset"), Thread.ref("limit-wrong-reset")];
    const queueTwo = (threadId: ThreadId) =>
      Story.when(
        Thread.queue(threadId, "REPORT 1", fromAgent),
        Thread.queue(threadId, "REPORT 2", fromAgent),
      );
    const bothWait = (threadId: ThreadId) => [
      Story.advance("5 seconds"),
      Story.advance("5 seconds"),
      Story.runs(threadId, ["failed", "queued", "queued"]),
    ];
    return Story.make({
      name: "limit-stale-reset",
      settings: { batchQueuedAgentMessages: false },
    })(
      Story.runningTurn(stale, "work"),
      queueTwo(stale),
      limited(stale, -60_000),
      ...bothWait(stale),
      ...loginAnswers(Thread.ref("limit-stale-reset-direct")),
      Story.turnStarts(stale, /REPORT 1$/),
      ...finishes(stale),
      Story.turnStarts(stale, /REPORT 2$/),
      Story.emit(Provider.turnCompleted(stale)),

      Story.runningTurn(wrong, "work"),
      queueTwo(wrong),
      limited(wrong, 60 * 60_000),
      ...bothWait(wrong),
      Story.advance("1 hour"),
      Story.turnStarts(wrong, /REPORT 1$/),
      limited(wrong, -60_000),
      ...bothWait(wrong),
      // Nobody else asks, so it tries again by itself, but not at every look.
      Story.advance("10 minutes"),
      Story.turnStarts(wrong, /REPORT 1$/),
      Story.emit(Provider.turnCompleted(wrong)),
      Story.turnStarts(wrong, /REPORT 2$/),
      Story.emit(Provider.turnCompleted(wrong)),
    );
  });

  it.effect("starts a waiting report on the next look after a read failed once", () => {
    const t1 = Thread.ref("limit-failed-read");
    let failRead = false;
    return Story.make({
      name: "limit-failed-read",
      wrapProjectionStore: (store) => ({
        ...store,
        canStartQueuedRun: Effect.fn("test.canStartQueuedRun")(function* (threadId) {
          if (!failRead || threadId !== t1) return yield* store.canStartQueuedRun(threadId);
          failRead = false;
          return yield* new ProjectionStore.ProjectionStoreReadError({ threadId });
        }),
      }),
    })(
      Story.runningTurn(t1, "work"),
      Story.when(Thread.queue(t1, "REPORT", fromAgent)),
      limited(t1, 5 * DAY_MS),
      ...loginAnswers(Thread.ref("limit-failed-read-direct")).slice(0, -1),
      Story.projection(t1, () => void (failRead = true)),
      Story.advance("1 second"),
      Story.runs(t1, ["failed", "queued"]),
      Story.advance("5 seconds"),
      Story.turnStarts(t1, /REPORT$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("goes on after a restart, with the queue and the request kept", () => {
    const [armed, queued] = [Thread.ref("limit-restart-a"), Thread.ref("limit-restart-q")];
    return Story.make({ name: "limit-restart", continueThreadsAfterServerUpdate: true })(
      ...stopsOnLimit(armed),
      Story.runningTurn(queued, "work"),
      Story.when(Thread.queue(queued, "MINE"), Thread.queue(queued, "REPORT", fromAgent)),
      limited(queued, 5 * DAY_MS),
      Story.reconcile("shutdown"),
      Story.reconcile("startup"),
      Story.resumeQueuedRuns(),
      Story.runs(queued, ["failed", "queued:held", "queued"]),
      ...loginAnswers(Thread.ref("limit-restart-direct")),
      Story.turnStarts(armed, resumes),
      ...finishes(armed),
      Story.turnStarts(queued, /REPORT$/),
      Story.emit(Provider.turnCompleted(queued)),
    );
  });

  it.effect("a Stop during a try stands, whatever the provider says next", () => {
    const t1 = Thread.ref("limit-stopped-try");
    const direct = Thread.ref("limit-stopped-try-direct");
    return Story.make({ name: "limit-stopped-try" })(
      ...stopsOnLimit(t1),
      ...loginAnswers(direct),
      Story.turnStarts(t1, resumes),
      Story.when(Thread.stop(t1)),
      Story.turnInterrupts(t1),
      Story.emit(Provider.noWait(Provider.turnFailed(t1, { message: "x", class: "usage_limit" }))),
      Story.advance("1 hour"),
      ...loginAnswers(direct, "again"),
      Story.advance("6 days"),
      Story.projection(t1, ({ runs, thread }) => {
        assert.equal(runs.length, 2);
        assert.notEqual(thread.limitRecovery?.autoResume, true);
      }),
    );
  });

  const delegates = (parent: ThreadId, child: ThreadId) => [
    Story.runningTurn(parent, "coordinate"),
    Story.when(Thread.delegate(parent, "review", { as: child, completionWake: "always" })),
    Story.turnStarts(child),
    Story.emit(Provider.turnCompleted(parent)),
  ];
  const stillWaits = (parent: ThreadId, child: ThreadId) => [
    Story.runs(child, ["starting"]),
    Story.runs(parent, ["completed"]),
    Story.projection(parent, ({ subagents }) =>
      assert.deepEqual(
        subagents.map((task) => task.status),
        ["running"],
      ),
    ),
    Story.projection(child, ({ visibleTurnItems }) =>
      assert.isFalse(visibleTurnItems.some(({ item }) => item.type === "error")),
    ),
  ];

  it.effect("a refused delegated task waits again, and its parent only hears the result", () => {
    const [parent, child] = [Thread.ref("limit-task-parent"), Thread.ref("limit-task-child")];
    return Story.make({ name: "limit-task", continueThreadsAfterServerUpdate: true })(
      ...delegates(parent, child),
      limited(child, DAY_MS),
      ...stillWaits(parent, child),
      // A timed trial, refused too.
      Story.advance("10 minutes"),
      Story.turnStarts(child),
      limited(child, DAY_MS),
      ...stillWaits(parent, child),
      Story.reconcile("shutdown"),
      Story.reconcile("startup"),
      ...stillWaits(parent, child),
      Story.advance("30 minutes"),
      Story.turnStarts(child),
      limited(child, DAY_MS),
      ...stillWaits(parent, child),
      ...loginAnswers(Thread.ref("limit-task-direct")),
      Story.turnStarts(child),
      Story.emit(Provider.assistantMessage(child, "DONE")),
      Story.emit(Provider.turnCompleted(child)),
      Story.turnStarts(parent),
      Story.emit(Provider.turnCompleted(parent)),
      Story.runs(child, ["completed"]),
      Story.projection(parent, ({ subagents }) => assert.equal(subagents[0]?.result, "DONE")),
    );
  });

  /** Claude Code starts this turn itself when background work ends, and mt3 only shows it. */
  const commandDone = {
    createdBy: "agent",
    creationSource: "provider",
    notification: {
      source: { kind: "command" },
      outcome: "completed",
      summary: "Command finished",
    },
  } as const;
  /** Nothing of the refused turn is left in Claude Code, so its text has to go out as a prompt. */
  const isOwed = (threadId: ThreadId) =>
    Story.projection(threadId, ({ messages }) => {
      const wakes = messages.filter((message) => message.notification !== undefined);
      assert.deepEqual(
        wakes.map((message) => [message.text, message.creationSource]),
        [["COMMAND_DONE", "server"]],
      );
    });

  it.effect.each(["lasting", "restarted"] as const)(
    "a helper woken into a limit is woken again with what it waited for, on a %s server",
    (server) => {
      const name = `limit-woken-${server}`;
      const [parent, child] = [Thread.ref(`${name}-parent`), Thread.ref(`${name}-child`)];
      return Story.make({ name, continueThreadsAfterServerUpdate: true })(
        ...delegates(parent, child),
        Story.emit(
          Provider.backgroundTasks(child, [{ taskId: "build", kind: "command", awaited: true }]),
        ),
        Story.emit(Provider.assistantMessage(child, "WAITING")),
        Story.emit(Provider.turnCompleted(child)),
        Story.when(Thread.queue(child, "COMMAND_DONE", commandDone)),
        Story.turnStarts(child, "COMMAND_DONE"),
        Story.emit(Provider.backgroundTasks(child, [])),
        limited(child, DAY_MS),
        Story.runs(child, ["completed", "starting"]),
        isOwed(child),
        Story.advance("10 minutes"),
        Story.turnStarts(child, "COMMAND_DONE"),
        limited(child, DAY_MS),
        ...(server === "restarted"
          ? [Story.reconcile("shutdown"), Story.reconcile("startup")]
          : []),
        Story.runs(child, ["completed", "starting"]),
        isOwed(child),
        ...loginAnswers(Thread.ref(`${name}-direct`)),
        Story.turnStarts(child, "COMMAND_DONE"),
        // Its parent hears nothing of the refusals, only the result.
        Story.runs(parent, ["completed"]),
        Story.emit(Provider.assistantMessage(child, "DONE")),
        Story.emit(Provider.turnCompleted(child)),
        Story.runs(child, ["completed", "completed"]),
        Story.turnStarts(parent),
        Story.emit(Provider.turnCompleted(parent)),
        Story.projection(parent, ({ subagents }) => assert.equal(subagents[0]?.result, "DONE")),
      );
    },
  );

  it.effect("a helper reports the last answer when an earlier wake had nothing left to say", () => {
    const [parent, child] = [Thread.ref("wakes-parent"), Thread.ref("wakes-child")];
    return Story.make({ name: "helper-two-wakes" })(
      ...delegates(parent, child),
      Story.emit(
        Provider.backgroundTasks(child, [{ taskId: "build", kind: "command", awaited: true }]),
      ),
      Story.emit(Provider.turnCompleted(child)),
      Story.when(Thread.queue(child, "FIRST_DONE", commandDone)),
      Story.turnStarts(child, "FIRST_DONE"),
      Story.when(Thread.queue(child, "SECOND_DONE", commandDone)),
      Story.emit(Provider.backgroundTasks(child, [])),
      Story.emit(Provider.turnCompleted(child)),
      Story.runs(parent, ["completed"]),
      Story.turnStarts(child, "SECOND_DONE"),
      Story.emit(Provider.assistantMessage(child, "DONE")),
      Story.emit(Provider.turnCompleted(child)),
      Story.turnStarts(parent),
      Story.emit(Provider.turnCompleted(parent)),
      Story.projection(parent, ({ subagents }) => assert.equal(subagents[0]?.result, "DONE")),
    );
  });

  it.effect.each(["lasting", "restarted"] as const)(
    "a finished command behind a limit wakes its thread once the login answers, on a %s server",
    (server) => {
      const t1 = Thread.ref(`limit-wake-${server}`);
      const direct = Thread.ref(`limit-wake-${server}-direct`);
      return Story.make({ name: `limit-wake-${server}`, continueThreadsAfterServerUpdate: true })(
        Story.runningTurn(t1, "work"),
        Story.when(Thread.queue(t1, "COMMAND_DONE", commandDone)),
        limited(t1, 5 * DAY_MS),
        Story.runs(t1, ["failed", "queued"]),
        ...loginAnswers(direct),
        Story.turnStarts(t1, "COMMAND_DONE"),
        limited(t1, 5 * DAY_MS),
        ...(server === "restarted"
          ? [Story.reconcile("shutdown"), Story.reconcile("startup"), Story.resumeQueuedRuns()]
          : []),
        Story.runs(t1, ["failed", "queued"]),
        isOwed(t1),
        Story.advance("10 minutes"),
        ...loginAnswers(direct, "again"),
        Story.turnStarts(t1, "COMMAND_DONE"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed"]),
      );
    },
  );

  it.effect("a delegated task that did work before the limit fails", () => {
    const [parent, child] = [Thread.ref("limit-task2-parent"), Thread.ref("limit-task2-child")];
    return Story.make({ name: "limit-task2" })(
      ...delegates(parent, child),
      Story.emit(Provider.commandItem(child, { id: "ls", command: "ls", status: "completed" })),
      limited(child, DAY_MS),
      Story.runs(child, ["failed"]),
      Story.turnStarts(parent),
      Story.emit(Provider.turnCompleted(parent)),
    );
  });

  it.effect("the ninth refusal of a delegated task fails it", () => {
    const [parent, child] = [Thread.ref("limit-task3-parent"), Thread.ref("limit-task3-child")];
    return Story.make({ name: "limit-task3" })(
      ...delegates(parent, child),
      ...[10, 30, 90, 270, 360, 360, 360, 360].flatMap((minutes) => [
        limited(child, 90 * DAY_MS),
        ...stillWaits(parent, child),
        Story.advance(`${minutes} minutes`),
        Story.turnStarts(child),
      ]),
      limited(child, 90 * DAY_MS),
      Story.runs(child, ["failed"]),
      Story.turnStarts(parent),
      Story.emit(Provider.turnCompleted(parent)),
    );
  });

  it.effect("archiving a task that waits for the limit cancels it", () => {
    const [parent, child] = [Thread.ref("limit-task4-parent"), Thread.ref("limit-task4-child")];
    return Story.make({ name: "limit-task4" })(
      ...delegates(parent, child),
      limited(child, DAY_MS),
      Story.when(Thread.archive(child)),
      Story.runs(child, ["cancelled"]),
      Story.turnStarts(parent),
      Story.emit(Provider.turnCompleted(parent)),
      Story.advance("2 days"),
      Story.runs(child, ["cancelled"]),
    );
  });
});

describe("Spec: Messages held for later", () => {
  const batchOf = (...texts: ReadonlyArray<string>) =>
    new RegExp(`^\\[T3 Code: ${texts.length} [\\s\\S]*${texts.join("\\n\\n[\\s\\S]*\\n")}$`);
  const auto = {
    createdBy: "agent",
    creationSource: "mcp",
    senderThreadId: Thread.ref("lead"),
    deliveryIntent: "auto",
  } as const;
  const idle = (threadId: ReturnType<typeof Thread.ref>) => [
    Story.runningTurn(threadId, "first"),
    Story.emit(Provider.turnCompleted(threadId)),
  ];

  it.effect.each(["codex", "claudeAgent"] as const)(
    "starts one %s turn for every held message when the first one's time comes",
    (driver) => {
      const t1 = Thread.ref(`later-idle-${driver}`);
      return Story.make({
        name: `later-idle-${driver}`,
        defaultModel: { instanceId: ProviderInstanceId.make(driver), model: "model" },
        providers: { [driver]: { driver } },
      })(
        ...idle(t1),
        Story.when(Thread.later(t1, "ALPHA")),
        Story.advance("3 minutes"),
        Story.when(Thread.later(t1, "BRAVO", { senderThreadId: Thread.ref("other") })),
        Story.advance("119 seconds"),
        Story.runs(t1, ["completed", "queued:held", "queued:held"]),
        // An idle thread still reads as idle while messages wait.
        Story.shell(t1, (shell) => assert.equal(shell.status, "completed")),
        Story.advance("1 second"),
        Story.turnStarts(t1, batchOf("ALPHA", "BRAVO")),
        // A busy thread gets a `later` message the way it gets an `auto` one.
        Story.when(Thread.later(t1, "CHARLIE")),
        Story.call(Provider.steerTurn, { threadId: t1, text: /CHARLIE$/ }),
        Story.succeed(Provider.steerTurn),
        Story.emit(Provider.turnCompleted(t1)),
      );
    },
  );

  it.effect("starts an ordinary message at once in a thread that never had a turn", () => {
    const t1 = Thread.ref("ordinary-new-thread");
    return Story.make({ name: "ordinary-new-thread" })(
      Story.when(Thread.create(t1)),
      Story.when(Thread.later(t1, "ORDINARY", { keepOnSettle: true })),
      Story.turnStarts(t1, /ORDINARY$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("holds a message for a thread that never ran", () => {
    const t1 = Thread.ref("later-new-thread");
    return Story.make({ name: "later-new-thread", settings: { laterMessageHoldMinutes: 1 } })(
      Story.when(Thread.create(t1)),
      Story.when(Thread.later(t1, "ALPHA")),
      Story.runs(t1, ["queued:held"]),
      Story.advance("1 minute"),
      Story.turnStarts(t1, /ALPHA$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect.each(["agent message", "scheduled run", "subagent result"] as const)(
    "joins held messages to the turn an earlier %s starts",
    (wake) => {
      const t1 = Thread.ref("later-woken");
      const child = Thread.ref("later-woken-child");
      return Story.make({ name: `later-woken-${wake}` })(
        Story.runningTurn(t1, "first"),
        ...(wake === "subagent result"
          ? [
              Story.when(Thread.delegate(t1, "review", { as: child, completionWake: "always" })),
              Story.turnStarts(child),
            ]
          : []),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
        ...(wake === "subagent result"
          ? [
              Story.emit(Provider.assistantMessage(child, "WAKE")),
              Story.emit(Provider.turnCompleted(child)),
            ]
          : [
              Story.when(
                wake === "agent message"
                  ? Thread.send(t1, "WAKE", auto)
                  : Thread.send(t1, "WAKE", {
                      scheduledTaskId: ScheduledTaskId.make("task:wake"),
                    }),
              ),
            ]),
        // Only a scheduled prompt keeps to itself.
        ...(wake !== "scheduled run"
          ? [Story.turnStarts(t1, /^(?=[\s\S]*WAKE)[\s\S]*ALPHA[\s\S]*BRAVO/)]
          : [
              Story.turnStarts(t1, /WAKE/),
              ...["ALPHA", "BRAVO"].flatMap((text) => [
                Story.call(Provider.steerTurn, { threadId: t1, text: new RegExp(`${text}$`) }),
                Story.succeed(Provider.steerTurn),
              ]),
            ]),
        Story.emit(Provider.turnCompleted(t1)),
        // Their time passes without another turn.
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect(
    "an urgent message is read after its sender's held one, in one prompt or its own turn",
    () => {
      const t1 = Thread.ref("order-urgent");
      const t2 = Thread.ref("order-urgent-fresh");
      return Story.make({ name: "order-urgent" })(
        ...[t1, t2].flatMap(idle),
        Story.when(Thread.later(t1, "FIRST", { keepOnSettle: true })),
        Story.advance("1 minute"),
        Story.when(Thread.send(t1, "URGENT", auto)),
        Story.turnStarts(t1, batchOf("FIRST", "URGENT")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.later(t2, "FIRST", { keepOnSettle: true })),
        Story.advance("1 minute"),
        Story.when(Thread.send(t2, "FRESH", { ...auto, freshContext: true })),
        Story.call(Provider.unloadThread, { threadId: t2 }),
        Story.succeed(Provider.unloadThread),
        Story.turnStarts(t2, /FIRST$/),
        Story.emit(Provider.turnCompleted(t2)),
        Story.turnStarts(t2, /FRESH$/),
        Story.emit(Provider.turnCompleted(t2)),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect(
    "a second message does not overtake its sender's held one behind a person's turn",
    () => {
      const t1 = Thread.ref("order-behind-user");
      const other = { ...auto, senderThreadId: Thread.ref("other") };
      return Story.make({ name: "order-behind-user" })(
        ...idle(t1),
        Story.when(Thread.later(t1, "FIRST", { keepOnSettle: true })),
        Story.when(Thread.send(t1, "USER")),
        Story.turnStarts(t1, "USER"),
        Story.advance("1 minute"),
        Story.when(Thread.send(t1, "SECOND", auto)),
        // Another sender's message has nothing to overtake.
        Story.when(Thread.send(t1, "OTHER", other)),
        Story.call(Provider.steerTurn, { threadId: t1, text: /OTHER$/ }),
        Story.succeed(Provider.steerTurn),
        Story.emit(Provider.turnCompleted(t1)),
        Story.turnStarts(t1, batchOf("FIRST", "SECOND")),
        Story.emit(Provider.turnCompleted(t1)),
      );
    },
  );

  it.effect("a message for later that a newer one passed says when it was sent", () => {
    const t1 = Thread.ref("order-later");
    return Story.make({ name: "order-later" })(
      ...idle(t1),
      Story.when(Thread.later(t1, "REPORT")),
      Story.when(Thread.send(t1, "USER")),
      Story.turnStarts(t1, "USER"),
      Story.advance("1 minute"),
      Story.when(Thread.send(t1, "NEWER", auto)),
      Story.call(Provider.steerTurn, { threadId: t1, text: /NEWER$/ }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(
        t1,
        /^\[T3 Code: sent 1970-01-01T00:00:00\.000Z, before newer messages you already have, by the agent in T3 thread "thread:lead"\.\]\nREPORT$/,
      ),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts held messages as one turn after a person's turn, also past a restart", () => {
    const t1 = Thread.ref("later-after");
    const t2 = Thread.ref("later-after-restart");
    return Story.make({ name: "later-after" })(
      ...[t1, t2].flatMap(idle),
      Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
      Story.when(Thread.later(t2, "ALPHA"), Thread.later(t2, "BRAVO")),
      Story.when(Thread.send(t1, "WAKE")),
      Story.turnStarts(t1, "WAKE"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, batchOf("ALPHA", "BRAVO")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.send(t2, "WAKE")),
      Story.turnStarts(t2, "WAKE"),
      Story.reconcile("startup"),
      Story.turnStarts(t2, /^Continue where you left off/),
      Story.emit(Provider.turnCompleted(t2)),
      Story.turnStarts(t2, batchOf("ALPHA", "BRAVO")),
      Story.emit(Provider.turnCompleted(t2)),
    );
  });

  it.effect.each(["agent message", "scheduled run"] as const)(
    "puts held messages into the prompt of an %s when the agent takes none mid-turn",
    (wake) => {
      const t1 = Thread.ref("later-no-steer");
      return Story.make({
        name: `later-no-steer-${wake}`,
        providers: {
          codex: {
            driver: "codex",
            capabilities: { turns: { supportsActiveSteering: false } },
          },
        },
      })(
        ...idle(t1),
        Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
        Story.advance("1 minute"),
        Story.when(
          Thread.send(
            t1,
            "WAKE",
            wake === "agent message" ? auto : { scheduledTaskId: ScheduledTaskId.make("task:w") },
          ),
        ),
        Story.turnStarts(t1, batchOf("ALPHA", "BRAVO", "WAKE")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect("puts held messages into the first prompt after a provider switch", () => {
    const story = Story.make({
      name: "later-switch",
      defaultModel: codexModel,
      providers: {
        codex: { driver: "codex" },
        claude: {
          driver: "claudeAgent",
          capabilities: { turns: { supportsActiveSteering: false } },
        },
      },
    });
    const t1 = Thread.ref("later-switch");
    return story(
      ...idle(t1),
      Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
      Story.advance("1 minute"),
      Story.when(Thread.switchProvider(t1, claudeModel)),
      Story.when(Thread.send(t1, "WAKE", auto)),
      Story.call(story.providers.codex.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.codex.unloadThread),
      Story.call(story.providers.claude.startTurn, {
        threadId: t1,
        text: /\[T3 Code: 3 [\s\S]*ALPHA\n[\s\S]*BRAVO\n[\s\S]*WAKE$/,
      }),
      Story.succeed(story.providers.claude.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("10 minutes"),
    );
  });

  it.effect("starts one turn for due messages when batching the queue is off", () => {
    const t1 = Thread.ref("later-unbatched");
    return Story.make({
      name: "later-unbatched",
      settings: { batchQueuedAgentMessages: false },
    })(
      ...idle(t1),
      Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
      Story.advance("5 minutes"),
      Story.turnStarts(t1, batchOf("ALPHA", "BRAVO")),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts at once instead of waiting while a merge from a fork is pending", () => {
    const t1 = Thread.ref("later-merge");
    const fork = Thread.ref("later-merge-fork");
    return Story.make({ name: "later-merge" })(
      ...idle(t1),
      Story.when(Thread.fork(t1, fork)),
      Story.when(Thread.send(fork, "FORK")),
      Story.call(Provider.forkThread, { threadId: fork }),
      Story.succeed(Provider.forkThread),
      Story.turnStarts(fork, "FORK"),
      Story.emit(Provider.turnCompleted(fork)),
      Story.when(Thread.mergeBack(fork, t1)),
      Story.when(Thread.later(t1, "ALPHA")),
      Story.turnStarts(t1, /ALPHA$/),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("delivers due messages after one failed try, and after dying before the start", () => {
    const failing = Thread.ref("later-retry");
    const crashed = Thread.ref("later-crash");
    let failRead = false;
    let failStart = false;
    let dieBeforeStart = false;
    return Story.make({
      name: "later-retry",
      wrapProjectionStore: (store) => ({
        ...store,
        getHeldQueuedRuns: Effect.fn("test.getHeldQueuedRuns")(function* (threadId) {
          if (failRead) {
            failRead = false;
            return yield* new ProjectionStore.ProjectionStoreReadError({ threadId });
          }
          return yield* store.getHeldQueuedRuns(threadId);
        }),
        canStartQueuedRun: Effect.fn("test.canStartQueuedRun")(function* (threadId) {
          if (failStart) {
            failStart = false;
            return yield* new ProjectionStore.ProjectionStoreReadError({ threadId });
          }
          if (dieBeforeStart) {
            dieBeforeStart = false;
            return false;
          }
          return yield* store.canStartQueuedRun(threadId);
        }),
      }),
    })(
      ...[failing, crashed].flatMap(idle),
      Story.when(Thread.later(failing, "ALPHA")),
      Story.projection(failing, () => void ((failRead = true), (failStart = true))),
      Story.advance("5 minutes"),
      Story.advance("1 minute"),
      Story.turnStarts(failing, /ALPHA$/),
      Story.emit(Provider.turnCompleted(failing)),
      Story.when(Thread.later(crashed, "BRAVO")),
      Story.projection(crashed, () => void (dieBeforeStart = true)),
      Story.advance("5 minutes"),
      Story.reconcile("startup"),
      Story.turnStarts(crashed, /BRAVO$/),
      Story.emit(Provider.turnCompleted(crashed)),
    );
  });

  it.effect.each([
    { when: "on time", down: "2 minutes", rest: "3 minutes" },
    { when: "at once when overdue", down: "10 minutes", rest: undefined },
  ] as const)("delivers held messages $when after a server restart", ({ down, rest }) => {
    const t1 = Thread.ref("later-restart");
    return Story.make({ name: `later-restart-${down}` })(
      ...idle(t1),
      Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
      Story.reconcile("shutdown"),
      Story.advance(down),
      Story.runs(t1, ["completed", "queued:held", "queued:held"]),
      Story.reconcile("startup"),
      ...(rest === undefined
        ? []
        : [Story.runs(t1, ["completed", "queued:held", "queued:held"]), Story.advance(rest)]),
      Story.turnStarts(t1, batchOf("ALPHA", "BRAVO")),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect(
    "keeps a stopped thread's message and wakes nobody for removed or archived ones",
    () => {
      const removed = Thread.ref("later-removed");
      const archived = Thread.ref("later-archived");
      const stopped = Thread.ref("later-stopped");
      return Story.make({ name: "later-no-wake" })(
        ...[removed, archived, stopped].flatMap(idle),
        Story.when(Thread.later(removed, "ALPHA")),
        Story.when(Thread.later(archived, "ALPHA")),
        Story.when(Thread.later(stopped, "ALPHA")),
        Story.when(Thread.cancelQueued(removed)),
        Story.when(Thread.archive(archived)),
        Story.when(Thread.stop(stopped)),
        Story.advance("10 minutes"),
        Story.runs(removed, ["completed", "cancelled:held"]),
        Story.runs(archived, ["completed", "cancelled:held"]),
        Story.runs(stopped, ["completed", "queued:held"]),
        Story.when(Thread.resumeQueue(stopped)),
        Story.turnStarts(stopped, /ALPHA$/),
        Story.emit(Provider.turnCompleted(stopped)),
      );
    },
  );

  it.effect(
    "keeps held messages through auto-settle and a snooze, and drops them on settle",
    () => {
      const t1 = Thread.ref("later-settle");
      return Story.make({ name: "later-settle" })(
        ...idle(t1),
        Story.when(Thread.later(t1, "ALPHA")),
        Story.when(Thread.autoSettle(t1)),
        Story.rejected("OrchestratorDispatchError", /waiting for its time/),
        Story.when(Thread.snooze(t1, 60)),
        Story.advance("5 minutes"),
        Story.turnStarts(t1, /ALPHA$/),
        Story.projection(t1, ({ thread }) => assert.isNotNull(thread.snoozedUntil)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.when(Thread.later(t1, "BRAVO")),
        Story.when(Thread.settle(t1)),
        Story.runs(t1, ["completed", "completed", "cancelled:held"]),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect(
    "keeps an ordinary held message through a settle, and reopens the thread for it",
    () => {
      const t1 = Thread.ref("ordinary-settle");
      return Story.make({ name: "ordinary-settle" })(
        ...idle(t1),
        Story.when(Thread.later(t1, "ORDINARY", { keepOnSettle: true }), Thread.later(t1, "LATER")),
        Story.when(Thread.settle(t1)),
        Story.runs(t1, ["completed", "queued:held", "cancelled:held"]),
        Story.projection(t1, ({ thread }) => assert.equal(thread.settledOverride, "settled")),
        Story.call(Provider.unloadThread, { threadId: t1 }),
        Story.succeed(Provider.unloadThread),
        Story.reconcile("startup"),
        Story.advance("4 minutes"),
        Story.projection(t1, ({ thread }) => assert.equal(thread.settledOverride, "settled")),
        Story.advance("1 minute"),
        Story.turnStarts(t1, /ORDINARY$/),
        Story.projection(t1, ({ thread }) => {
          assert.isNull(thread.settledOverride);
          assert.isNull(thread.settledAt);
        }),
        Story.emit(Provider.turnCompleted(t1)),
        Story.advance("10 minutes"),
      );
    },
  );

  it.effect("sends one held message now and takes the others into its turn", () => {
    const t1 = Thread.ref("later-send-now");
    return Story.make({ name: "later-send-now" })(
      ...idle(t1),
      Story.when(Thread.later(t1, "ALPHA"), Thread.later(t1, "BRAVO")),
      Story.when(Thread.startQueued(t1, 1)),
      Story.turnStarts(t1, /BRAVO$/),
      Story.call(Provider.steerTurn, { threadId: t1, text: /ALPHA$/ }),
      Story.succeed(Provider.steerTurn),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts no task and wakes no parent for a finished child's held message", () => {
    const parent = Thread.ref("later-parent");
    const child = Thread.ref("later-child");
    return Story.make({ name: "later-child" })(
      Story.runningTurn(parent, "delegate"),
      Story.when(Thread.delegate(parent, "review", { as: child, completionWake: "always" })),
      Story.turnStarts(child),
      Story.emit(Provider.turnCompleted(parent)),
      Story.emit(Provider.assistantMessage(child, "DONE")),
      Story.emit(Provider.turnCompleted(child)),
      Story.turnStarts(parent, /DONE/),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(
        Thread.later(child, "ALPHA", { senderThreadId: parent }),
        Thread.later(child, "BRAVO"),
      ),
      Story.advance("5 minutes"),
      Story.turnStarts(child, batchOf("ALPHA", "BRAVO")),
      Story.emit(Provider.turnCompleted(child)),
      Story.projection(parent, (projection) => assert.lengthOf(projection.subagents, 1)),
      Story.runs(parent, ["completed", "completed"]),
    );
  });
});
