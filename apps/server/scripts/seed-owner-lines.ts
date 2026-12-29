#!/usr/bin/env node
/**
 * Fills a new T3 home with about as much as the owner has, for scripts/check-owner-lines.ts:
 * projects, open, waiting, pinned and settled sessions, side chats, helpers and long chats. It
 * writes the events the server itself would store, through the server's own event sink, so nothing
 * has to run. What it made stands in owner-lines.json in the home.
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import * as EventStore from "../src/orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../src/persistence/Sqlite.ts";

const PROVIDER = ProviderInstanceId.make("devReplay");
const modelOf = (model = "showcase") => ({ instanceId: PROVIDER, model });

const PROJECTS = [
  "weather-station",
  "online-store",
  "robot-arm",
  "paper-draft",
  "photo-library",
  "home-server",
  "chess-engine",
  "recipe-book",
  "train-timetable",
  "music-player",
] as const;

type Question = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "user_input_request" }
>["questions"][number];

interface Seed {
  readonly name: string;
  readonly title: string;
  readonly project: string;
  readonly rounds: number;
  /** Minutes since the session was last active. */
  readonly age: number;
  readonly pinned?: boolean;
  readonly settled?: boolean;
  /** Finished and not looked at since. */
  readonly unseen?: boolean;
  readonly parent?: string;
  readonly kind?: "side-chat" | "helper";
  /** What the free replay agent does with the next message; it only shows an answer unless set. */
  readonly model?: string;
  readonly asks?: {
    readonly questions: ReadonlyArray<Question>;
    readonly context?: string;
    readonly minutes: number;
  };
}

const option = (label: string, description: string) => ({ label, description });
const DATABASE: Question = {
  id: "0",
  header: "Database",
  question: "Which database should the shop use?",
  options: [
    option("SQLite (Recommended)", "Nothing to look after. Enough until there is a second server."),
    option("PostgreSQL", "More work now, ready for several servers."),
  ],
};
const LONG_CONTEXT = Array.from(
  { length: 40 },
  (_, index) =>
    `Point ${index + 1}: what was measured for the shop, and what it means for the choice.`,
).join("\n\n");

/** The open sessions: a person's normal week, with what the lines need by name. */
const OPEN: ReadonlyArray<Seed> = [
  ...(
    [
      ["ask-1", "Pick a database", "online-store", 3],
      ["ask-2", "Choose the sensor", "weather-station", 5],
      ["ask-3", "Name the new gripper", "robot-arm", 40],
      ["ask-closed", "Which export format", "train-timetable", 8],
      ["ask-pinned", "Order of the chapters", "paper-draft", 6],
      ["ask-long", "Plan the big move", "online-store", 4],
    ] as const
  ).map(([name, title, project, minutes]): Seed => ({
    name,
    title,
    project,
    rounds: name === "ask-long" ? 40 : 2,
    age: minutes,
    ...(name === "ask-pinned" ? { pinned: true } : {}),
    asks: {
      minutes,
      questions:
        name === "ask-2"
          ? [
              DATABASE,
              {
                id: "1",
                header: "Backup",
                question: "How often should it be copied?",
                options: [option("Daily", "One copy each night."), option("Weekly", "Less space.")],
              },
            ]
          : [DATABASE],
      ...(name === "ask-1" || name === "ask-long" ? { context: LONG_CONTEXT } : {}),
    },
  })),
  ...Array.from({ length: 8 }, (_, index): Seed => ({
    name: `pin-${index + 1}`,
    title: `Kept in sight ${index + 1}`,
    project: PROJECTS[index % 5] ?? PROJECTS[0],
    rounds: 3,
    age: 300 + index,
    pinned: true,
  })),
  { name: "long-1", title: "Long talk one", project: "weather-station", rounds: 90, age: 20 },
  {
    name: "long-2",
    title: "Long talk two",
    project: "weather-station",
    rounds: 60,
    age: 21,
    model: "bench-heavy",
  },
  { name: "long-3", title: "Long talk three", project: "weather-station", rounds: 40, age: 22 },
  {
    name: "work-1",
    title: "Runs in the background",
    project: "weather-station",
    rounds: 6,
    age: 23,
    model: "bench-stream",
  },
  ...Array.from({ length: 4 }, (_, index): Seed => ({
    name: `asks-later-${index + 1}`,
    title: `Asks a question later ${index + 1}`,
    project: "photo-library",
    rounds: 3,
    age: 27 + index,
    model: "question",
  })),
  { name: "side-parent", title: "Has side chats", project: "weather-station", rounds: 4, age: 24 },
  { name: "help-parent", title: "Has helpers", project: "online-store", rounds: 4, age: 25 },
  { name: "both-parent", title: "Has both below it", project: "robot-arm", rounds: 4, age: 26 },
  {
    name: "done-1",
    title: "Finished unseen",
    project: "weather-station",
    rounds: 2,
    age: 12,
    unseen: true,
  },
  {
    name: "done-2",
    title: "Also finished",
    project: "photo-library",
    rounds: 2,
    age: 14,
    unseen: true,
  },
  ...Array.from({ length: 37 }, (_, index): Seed => ({
    name: `plain-${index + 1}`,
    title: `Task ${index + 1} of the week`,
    project: PROJECTS[index % PROJECTS.length] ?? PROJECTS[0],
    rounds: 2,
    age: 60 + index * 7,
  })),
];

const BELOW: ReadonlyArray<Seed> = (
  [
    ["side-parent", "side-chat", 2],
    ["both-parent", "side-chat", 1],
    ["help-parent", "helper", 3],
    ["both-parent", "helper", 2],
    ["pin-1", "side-chat", 1],
    ["ask-1", "side-chat", 1],
  ] as const
).flatMap(([parent, kind, count]) =>
  Array.from({ length: count }, (_, index): Seed => ({
    name: `${parent}-${kind}-${index + 1}`,
    title: `${kind === "helper" ? "Helper" : "Side chat"} ${index + 1} of ${parent}`,
    project: OPEN.find(({ name }) => name === parent)?.project ?? PROJECTS[0],
    rounds: 2,
    age: 30 + index,
    parent,
    kind,
  })),
);

const SETTLED: ReadonlyArray<Seed> = Array.from({ length: 300 }, (_, index) => ({
  name: `settled-${index + 1}`,
  title: `Settled task ${index + 1}`,
  project: PROJECTS[index % PROJECTS.length] ?? PROJECTS[0],
  rounds: 1,
  age: 1_500 + index * 60,
  settled: true,
}));

/** What another of the owner's machines holds: one project of the same repository. */
const SECOND_MACHINE: ReadonlyArray<Seed> = Array.from({ length: 4 }, (_, index) => ({
  name: `second-${index + 1}`,
  title: `On the second machine ${index + 1}`,
  project: "weather-station",
  rounds: 2,
  age: 90 + index,
}));

const userText = (seed: Seed, round: number) =>
  `${seed.title}, request ${round}: look at the part that was slow and say what changed.`;
const agentText = (seed: Seed, round: number) =>
  round % 5 === 0
    ? `Round ${round}.\n\n1. The first step reads the file once.\n2. The second step keeps the result.\n\n\`\`\`ts\nexport const step${round} = (input: string) => input.trim().split("\\n");\n\`\`\`\n\nBoth steps have a test.`
    : `Round ${round}: the part that was slow reads each file once now and keeps what it found. It took four seconds before and takes one now, also with the large example. Nothing else changed, and every test passes. The next step is the page that lists the results.`;

const threadIdOf = (name: string) => ThreadId.make(`owner-lines-${name}`);
const projectIdOf = (machine: string, project: string) => ProjectId.make(`${machine}-${project}`);

function eventsOf(seed: Seed, machine: string, now: DateTime.Utc) {
  const threadId = threadIdOf(seed.name);
  const ago = (minutes: number) => DateTime.subtract(now, { minutes });
  const parentThreadId = seed.parent === undefined ? null : threadIdOf(seed.parent);
  const start = ago(seed.age + seed.rounds * 2);
  const end = ago(seed.age);
  const thread: OrchestrationV2AppThread = {
    createdBy: seed.kind === "helper" ? "agent" : "user",
    creationSource: seed.kind === "helper" ? "mcp" : "web",
    id: threadId,
    projectId: projectIdOf(machine, seed.project),
    title: seed.title,
    titleRenamed: true,
    providerInstanceId: PROVIDER,
    modelSelection: modelOf(seed.model),
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId,
      relationshipToParent:
        seed.kind === undefined ? null : seed.kind === "helper" ? "subagent" : "fork",
      rootThreadId: parentThreadId ?? threadId,
      ...(seed.kind === "side-chat" ? { sideChat: true } : {}),
    },
    forkedFrom: null,
    createdAt: start,
    updatedAt: end,
    archivedAt: null,
    settledOverride: seed.settled ? "settled" : null,
    settledAt: seed.settled ? end : null,
    pinnedAt: seed.pinned ? start : null,
    lastVisitedAt: seed.unseen ? start : now,
    deletedAt: null,
  };
  const events: Array<OrchestrationV2DomainEvent> = [];
  let count = 0;
  const base = (occurredAt: DateTime.Utc) => ({
    id: EventId.make(`${threadId}:event:${++count}`),
    threadId,
    occurredAt,
  });
  events.push({ ...base(start), type: "thread.created", payload: thread });
  for (let round = 1; round <= seed.rounds; round++) {
    const asks = round === seed.rounds ? seed.asks : undefined;
    const at = ago(seed.age + (seed.rounds - round) * 2 + 1);
    const done = round === seed.rounds ? end : DateTime.add(at, { seconds: 40 });
    const runId = RunId.make(`${threadId}:run:${round}`);
    const rootNodeId = NodeId.make(`${threadId}:node:${round}`);
    const userMessageId = MessageId.make(`${threadId}:user:${round}`);
    const agentMessageId = MessageId.make(`${threadId}:agent:${round}`);
    const item = (name: string, ordinal: number, nodeId: NodeId, time: DateTime.Utc) => ({
      id: TurnItemId.make(`${threadId}:item:${round}:${name}`),
      threadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: round * 1_000_000 + ordinal,
      title: null,
      startedAt: time,
      updatedAt: time,
    });
    const node = {
      threadId,
      runId,
      rootNodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      checkpointScopeId: null,
      startedAt: at,
    };
    const run = {
      id: runId,
      threadId,
      ordinal: round,
      providerInstanceId: PROVIDER,
      modelSelection: modelOf(seed.model),
      providerThreadId: null,
      userMessageId,
      rootNodeId,
      activeAttemptId: null,
      queuePosition: null,
      requestedAt: at,
      startedAt: at,
      checkpointId: null,
      contextHandoffId: null,
    } as const;
    events.push(
      {
        ...base(at),
        runId,
        type: "run.created",
        payload: { ...run, status: "running", completedAt: null },
      },
      {
        ...base(at),
        runId,
        type: "node.updated",
        payload: {
          ...node,
          id: rootNodeId,
          parentNodeId: null,
          kind: "root_turn",
          status: "completed",
          countsForRun: true,
          runtimeRequestId: null,
          completedAt: done,
        },
      },
      ...(["user", "assistant"] as const).flatMap((role): Array<OrchestrationV2DomainEvent> => {
        const isUser = role === "user";
        const time = isUser ? at : done;
        const text = isUser ? userText(seed, round) : agentText(seed, round);
        const creation = isUser
          ? ({ createdBy: "user", creationSource: "web" } as const)
          : ({ createdBy: "agent", creationSource: "provider" } as const);
        const messageId = isUser ? userMessageId : agentMessageId;
        return [
          {
            ...base(time),
            runId,
            type: "message.updated",
            payload: {
              ...creation,
              id: messageId,
              threadId,
              runId,
              nodeId: rootNodeId,
              role,
              text,
              attachments: [],
              streaming: false,
              createdAt: time,
              updatedAt: time,
            },
          },
          {
            ...base(time),
            runId,
            type: "turn-item.updated",
            payload: isUser
              ? {
                  ...item("user", 1, rootNodeId, time),
                  ...({ createdBy: "user", creationSource: "web" } as const),
                  status: "completed",
                  completedAt: time,
                  type: "user_message",
                  messageId,
                  inputIntent: "turn_start",
                  text,
                  attachments: [],
                }
              : {
                  ...item("agent", 2, rootNodeId, time),
                  status: "completed",
                  completedAt: time,
                  type: "assistant_message",
                  messageId,
                  text,
                  streaming: false,
                },
          },
        ];
      }),
      {
        ...base(done),
        runId,
        type: "run.updated",
        payload: { ...run, status: "completed", completedAt: done },
      },
    );
    if (asks === undefined) continue;
    const since = ago(asks.minutes);
    const requestId = RuntimeRequestId.make(`ask-user:${seed.name}`);
    const nodeId = NodeId.make(`${threadId}:question`);
    events.push(
      {
        ...base(since),
        runId,
        type: "node.updated",
        payload: {
          ...node,
          id: nodeId,
          parentNodeId: rootNodeId,
          kind: "user_input_request",
          status: "waiting",
          countsForRun: false,
          runtimeRequestId: requestId,
          startedAt: since,
          completedAt: null,
        },
      },
      {
        ...base(since),
        runId,
        type: "runtime-request.updated",
        payload: {
          id: requestId,
          nodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: since,
          resolvedAt: null,
        },
      },
      {
        ...base(since),
        runId,
        type: "turn-item.updated",
        payload: {
          ...item("question", 3, nodeId, since),
          status: "waiting",
          completedAt: null,
          type: "user_input_request",
          requestId,
          questions: asks.questions,
          responseMode: "message",
          ...(asks.context === undefined
            ? {}
            : { context: [{ type: "markdown", markdown: asks.context }] }),
        },
      },
    );
  }
  return events;
}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const seed = Effect.fn("seedOwnerLines")(function* (input: {
  readonly home: string;
  readonly folders: string;
  readonly machine: "first" | "second";
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sink = yield* EventSink.EventSinkV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const now = yield* DateTime.now;
  const first = input.machine === "first";
  const projects = first ? PROJECTS : [PROJECTS[0]];
  for (const title of projects) {
    const projectId = projectIdOf(input.machine, title);
    const at = DateTime.formatIso(DateTime.subtract(now, { days: 30 }));
    yield* projectStore.apply({
      sequence: 0,
      eventId: EventId.make(`${projectId}:created`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: at,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title,
        workspaceRoot: path.join(input.folders, title),
        defaultModelSelection: null,
        scripts: [],
        createdAt: at,
        updatedAt: at,
      },
    });
  }
  const seeds = first ? [...SETTLED, ...OPEN, ...BELOW] : SECOND_MACHINE;
  yield* Effect.forEach(
    seeds,
    (each) => sink.write({ events: eventsOf(each, input.machine, now) }),
    { discard: true },
  );
  yield* fs.writeFileString(
    path.join(input.home, "owner-lines.json"),
    yield* encodeJson({
      projects: projects.map((title) => ({ title, id: projectIdOf(input.machine, title) })),
      sessions: seeds
        .filter(({ settled }) => settled !== true)
        .map(({ name, title, project, pinned, asks, parent, kind }) => ({
          name,
          id: threadIdOf(name),
          title,
          project,
          pinned: pinned === true,
          asks: asks !== undefined,
          ...(parent === undefined ? {} : { parent, kind }),
        })),
    }),
  );
});

const command = Command.make(
  "seed-owner-lines",
  {
    home: Flag.String("base-dir").pipe(Flag.withDescription("The new T3 home to fill.")),
    folders: Flag.String("projects-dir").pipe(
      Flag.withDescription("The folder that holds the folders of the projects."),
    ),
    machine: Flag.Literals("machine", ["first", "second"]).pipe(Flag.withDefault("first")),
  },
  (input) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const layerDatabase = SqlitePersistence.layerFromPath(
        path.join(input.home, "userdata/statev2.sqlite"),
      );
      const layerStores = Layer.mergeAll(
        EventStore.layer,
        ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
      ).pipe(Layer.provideMerge(layerDatabase));
      yield* seed(input).pipe(
        Effect.provide(
          Layer.mergeAll(EventSink.layer, ProjectStore.layer).pipe(Layer.provide(layerStores)),
        ),
      );
    }),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide([NodeServices.layer, NodeCrypto.layer]),
    NodeRuntime.runMain,
  );
}
