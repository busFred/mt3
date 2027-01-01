// An in-process environment for app render scenarios: a fetch stub for its HTTP API and a
// session that answers the shell, thread and config subscriptions from fixtures. Other RPCs
// stay pending so nothing retries on timers. Everything above the wire is the app's own.
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import type { VcsStatusStreamEvent } from "@t3tools/contracts/git";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  OrchestrationV2DispatchCommandError,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2PlanStep,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import { ServerConfig } from "@t3tools/contracts/server";
import type { TerminalMetadataStreamEvent } from "@t3tools/contracts/terminal";
import type {
  ConnectionAttemptError,
  ConnectionCatalogEntry,
  EnvironmentConnectionLease,
  RouteCheck,
} from "@t3tools/client-runtime/connection";
import type { WsRpcProtocolClient } from "@t3tools/client-runtime/rpc";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { APP_VERSION } from "~/branding";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as RpcSchema from "effect/rpc/RpcSchema";

export const ENVIRONMENT_ID = EnvironmentId.make("environment-render");
export const PROJECT_ID = ProjectId.make("project-render");
const CODEX = ProviderInstanceId.make("codex");
const MODEL = { instanceId: CODEX, model: "gpt-5.4" };
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
// After the last visit, so the wake is unseen.
const WOKE_AT = DateTime.makeUnsafe("2026-03-17T20:12:28.000Z");
const FAR_AHEAD = DateTime.makeUnsafe("2999-01-01T00:00:00.000Z");

const descriptor = {
  environmentId: ENVIRONMENT_ID,
  label: "Render scenarios",
  platform: { os: "linux", arch: "x64" },
  // A matching version, since a mismatch adds an update banner a typical user never sees.
  serverVersion: APP_VERSION,
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: {
    repositoryIdentity: true,
    sideChats: true,
    freshContext: true,
    worktreeLaunchWithoutBaseRef: true,
    fileAttachments: { maxUploadBytes: 10_000_000 },
    threadStop: true,
  },
};
const auth = {
  policy: "loopback-browser",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "t3_session",
};

const readyProvider = (
  instanceId: string,
  driver: string,
  models: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
) => ({
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-03-17T19:12:28.000Z",
  models: models.map((model) => ({ ...model, isCustom: false, capabilities: null })),
});
export const CODEX_PROVIDER = readyProvider(CODEX, "codex", [
  { slug: "gpt-5.4", name: "GPT-5.4" },
  { slug: "gpt-5.5", name: "GPT-5.5" },
]);
export const CLAUDE_PROVIDER = {
  ...readyProvider("claudeAgent", "claudeAgent", [
    { slug: "claude-opus-4-6", name: "Claude Opus 4.6" },
  ]),
  slashCommands: [{ name: "compact" }],
};

const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);
const makeServerConfig = (
  providers: ReadonlyArray<unknown>,
  supportsIssues = false,
  settings: Record<string, unknown> = {},
  scratchWorkspaceRoot?: string,
): ServerConfig => ({
  ...decodeServerConfig({
    environment: {
      ...descriptor,
      capabilities: { ...descriptor.capabilities, issues: supportsIssues },
    },
    auth,
    cwd: "/workspace/render",
    ...(scratchWorkspaceRoot !== undefined ? { scratchWorkspaceRoot } : {}),
    keybindingsConfigPath: "/workspace/.t3/keybindings.json",
    keybindings: [],
    issues: [],
    providers,
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/workspace/.t3/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings,
    threadSnapshotPagination: true,
    threadResumeCompletionMarker: true,
    shellResumeCompletionMarker: true,
  }),
  keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
});
let baseServerConfig = makeServerConfig([CODEX_PROVIDER]);
let otherSettings: ServerConfig["settings"] | undefined;
// A server only leaves threads out of the shell when it serves their families.
const serverConfig = (environmentId: EnvironmentId): ServerConfig => ({
  ...baseServerConfig,
  threadLinkMetadata: true,
  ...(environmentId !== ENVIRONMENT_ID && otherSettings
    ? {
        settings: otherSettings,
        environment: { ...baseServerConfig.environment, environmentId, label: "Other" },
      }
    : {}),
  ...(threads.some((thread) => thread.olderSettled) ? { shellThreadFamilies: true } : {}),
});

const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "render",
  workspaceRoot: "/workspace/render",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
};

const base = (threadId: ThreadId, runId: RunId, id: string, ordinal: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: AT,
  completedAt: AT,
  updatedAt: AT,
});

function userItem(threadId: ThreadId, runId: RunId, id: string, ordinal: number, text: string) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "user_message",
    messageId: MessageId.make(id),
    text,
    attachments: [],
    inputIntent: "turn_start",
    createdBy: "user",
    creationSource: "web",
  } satisfies OrchestrationV2TurnItem;
}

function assistantItem(
  threadId: ThreadId,
  runId: RunId,
  id: string,
  ordinal: number,
  text: string,
  streaming = false,
) {
  return {
    ...base(threadId, runId, id, ordinal),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming,
    ...(streaming ? { status: "running" as const, completedAt: null } : {}),
  } satisfies OrchestrationV2TurnItem;
}

function run(
  threadId: ThreadId,
  id: RunId,
  ordinal: number,
  userMessageId: string,
  modelSelection: ModelSelection = MODEL,
) {
  return {
    id,
    threadId,
    ordinal,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(userMessageId),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: AT,
    startedAt: AT,
    completedAt: AT,
    checkpointId: null,
    contextHandoffId: null,
  } satisfies OrchestrationV2Run;
}

export interface FakeThread {
  /** Makes this a side chat of that thread. */
  readonly sideChatOf?: ThreadId;
  /** Makes this a subagent the provider started under that thread, which takes no messages. */
  readonly providerSubagentOf?: ThreadId;
  /** Makes this an older settled thread the shell leaves out; only its family read returns it. */
  readonly olderSettled?: true;
  /** Makes this a thread whose snooze has ended, which the sidebar marks Woke until it is visited. */
  readonly woke?: true;
  /** Makes this a thread that is snoozed for good. */
  readonly snoozed?: true;
  readonly group?: { readonly id: string; readonly name: string };
  /** Pinned at this key. */
  readonly pinOrderKey?: string;
  /** Makes this a thread that waits for the user's answer to a question, since a time if given. */
  readonly asks?: true | typeof AT;
  /** Makes this a thread deleted on the server: the shell leaves it out and its detail says so. */
  readonly deleted?: true;
  /** Makes this an archived thread, which the shell leaves out as well. */
  readonly archived?: true;
  readonly tags?: ReadonlyArray<string>;
  readonly id: ThreadId;
  readonly title: string;
  /** Defaults to GPT-5.4 on Codex. */
  readonly modelSelection?: ModelSelection;
  /** The first is the thread's active provider thread. */
  readonly providerThreads?: ReadonlyArray<OrchestrationV2ProviderThread>;
  readonly issues?: OrchestrationV2ThreadShell["issues"];
  readonly pullRequests?: OrchestrationV2ThreadShell["pullRequests"];
  /** Makes this a thread a linked environment's agent started, delegated from that thread. */
  readonly linkOrigin?: OrchestrationV2ThreadShell["linkOrigin"];
  readonly delegatedFrom?: OrchestrationV2ThreadShell["delegatedFrom"];
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  /** Only needed for queued runs; the timeline shows the items. */
  readonly messages?: OrchestrationV2ThreadProjection["messages"];
  readonly runtimeRequests?: OrchestrationV2ThreadProjection["runtimeRequests"];
  /** The agent's to-do list, counted on the thread's row. */
  readonly todo?: ReadonlyArray<OrchestrationV2PlanStep>;
}

/** A thread of `turns` user prompts, each answered in markdown with a list and inline code. */
export function threadWithHistory(
  name: string,
  turns: number,
  modelSelection: ModelSelection = MODEL,
): FakeThread {
  const id = ThreadId.make(name);
  const runs: OrchestrationV2Run[] = [];
  const items: OrchestrationV2TurnItem[] = [];
  for (let turn = 0; turn < turns; turn++) {
    const runId = RunId.make(`${name}-run-${turn}`);
    runs.push(run(id, runId, turn + 1, `${name}-user-${turn}`, modelSelection));
    items.push(
      userItem(id, runId, `${name}-user-${turn}`, turn * 2, `${name}: question ${turn}`),
      assistantItem(
        id,
        runId,
        `${name}-assistant-${turn}`,
        turn * 2 + 1,
        `Answer ${turn} for ${name}.\n\n- checked \`Sidebar.tsx\`\n- ran the tests\n\n` +
          "The width is now `clamp(next, MIN_WIDTH, MAX_WIDTH)`, so the layout no longer jumps.",
      ),
    );
  }
  return { id, title: `Thread ${name}`, modelSelection, runs, items };
}

const parentOf = (thread: FakeThread) => thread.sideChatOf ?? thread.providerSubagentOf;

function shellOf(thread: FakeThread): OrchestrationV2ThreadShell {
  const latest = thread.runs.at(-1);
  const modelSelection = thread.modelSelection ?? MODEL;
  return {
    id: thread.id,
    projectId: PROJECT_ID,
    title: thread.title,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: thread.providerThreads?.[0]?.id ?? null,
    ...(thread.issues === undefined ? {} : { issues: thread.issues }),
    ...(thread.tags === undefined ? {} : { tags: [...thread.tags] }),
    ...(thread.todo === undefined
      ? {}
      : {
          todoProgress: {
            done: thread.todo.filter((step) => step.status === "completed").length,
            total: thread.todo.length,
          },
        }),
    ...(thread.pullRequests === undefined ? {} : { pullRequests: thread.pullRequests }),
    ...(thread.linkOrigin === undefined ? {} : { linkOrigin: thread.linkOrigin }),
    ...(thread.delegatedFrom === undefined ? {} : { delegatedFrom: thread.delegatedFrom }),
    lineage: {
      rootThreadId: parentOf(thread) ?? thread.id,
      parentThreadId: parentOf(thread) ?? null,
      relationshipToParent: thread.providerSubagentOf ? "subagent" : null,
      ...(thread.sideChatOf ? { sideChat: true } : {}),
    },
    forkedFrom: null,
    createdBy: thread.providerSubagentOf ? "agent" : "user",
    creationSource: thread.providerSubagentOf ? "provider" : "web",
    latestRunId: latest?.id ?? null,
    activeRunId: null,
    // Idle reads as waiting on the user, which shows a per-second duration in the sidebar.
    status: latest ? "completed" : "idle",
    pendingRuntimeRequest: thread.asks
      ? {
          id: RuntimeRequestId.make(`${thread.id}-question`),
          kind: "user_input",
          createdAt: thread.asks === true ? AT : thread.asks,
        }
      : null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    hasActionableProposedPlan: false,
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: thread.olderSettled ? "settled" : null,
    settledAt: thread.olderSettled ? AT : null,
    lastVisitedAt: AT,
    deletedAt: null,
    ...(thread.woke ? { snoozedAt: AT, snoozedUntil: WOKE_AT } : {}),
    ...(thread.snoozed ? { snoozedAt: AT, snoozedUntil: FAR_AHEAD } : {}),
    ...(thread.group ? { group: thread.group } : {}),
    ...(thread.pinOrderKey ? { pinnedAt: AT, pinOrderKey: thread.pinOrderKey } : {}),
  };
}

function projectionOf(thread: FakeThread): OrchestrationV2ThreadProjection {
  const shell = shellOf(thread);
  const visibleTurnItems: OrchestrationV2ProjectedTurnItem[] = thread.items.map(
    (item, position) => ({
      position,
      visibility: "local",
      sourceThreadId: thread.id,
      sourceItemId: item.id,
      item,
    }),
  );
  return {
    thread: {
      id: shell.id,
      projectId: shell.projectId,
      title: shell.title,
      providerInstanceId: shell.providerInstanceId,
      modelSelection: shell.modelSelection,
      runtimeMode: shell.runtimeMode,
      interactionMode: shell.interactionMode,
      branch: shell.branch,
      worktreePath: shell.worktreePath,
      activeProviderThreadId: shell.activeProviderThreadId,
      lineage: shell.lineage,
      forkedFrom: null,
      ...(shell.linkOrigin === undefined ? {} : { linkOrigin: shell.linkOrigin }),
      ...(shell.delegatedFrom === undefined ? {} : { delegatedFrom: shell.delegatedFrom }),
      createdBy: shell.createdBy,
      creationSource: shell.creationSource,
      createdAt: AT,
      updatedAt: AT,
      archivedAt: thread.archived ? AT : null,
      ...(shell.tags === undefined ? {} : { tags: shell.tags }),
      settledOverride: shell.settledOverride,
      settledAt: shell.settledAt,
      lastVisitedAt: AT,
      deletedAt: thread.deleted ? AT : null,
    },
    runs: [...thread.runs],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [...(thread.providerThreads ?? [])],
    providerTurns: [],
    runtimeRequests: [...(thread.runtimeRequests ?? [])],
    messages: [...(thread.messages ?? [])],
    plans: thread.todo
      ? [
          {
            id: PlanId.make(`${thread.id}-todo`),
            threadId: thread.id,
            runId: thread.runs.at(-1)?.id ?? null,
            nodeId: NodeId.make(`${thread.id}-todo`),
            status: "active",
            kind: "todo_list",
            steps: [...thread.todo],
          },
        ]
      : [],
    turnItems: [...thread.items],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems,
    updatedAt: AT,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Keyed by thread id: a live thread subscription's queue, for pushing events to it.
const threadSubscribers = new Map<string, Queue.Queue<OrchestrationV2ThreadStreamItem>>();
let terminalMetadataSubscriber: Queue.Queue<TerminalMetadataStreamEvent> | null = null;
let shellSubscriber: Queue.Queue<OrchestrationV2ShellStreamItem> | null = null;
let threads: ReadonlyArray<FakeThread> = [];
let dispatched: OrchestrationV2Command[] = [];
let acceptCommands = false;
let projects: ReadonlyArray<OrchestrationProjectShell> = [project];
let holdCommand: (command: OrchestrationV2Command) => boolean = () => false;
let pendingDispatches: Array<{
  readonly command: OrchestrationV2Command;
  readonly reply: Deferred.Deferred<never, OrchestrationV2DispatchCommandError>;
}> = [];
let sequence = 1;
const configSnapshot = (environmentId: EnvironmentId) => ({
  version: 1 as const,
  type: "snapshot" as const,
  config: serverConfig(environmentId),
});
const shellSnapshot = (): OrchestrationV2ShellStreamItem => ({
  kind: "snapshot",
  snapshot: {
    schemaVersion: 1,
    snapshotSequence: sequence,
    projects,
    threads: threads
      .filter((thread) => !thread.olderSettled && !thread.deleted && !thread.archived)
      .map(shellOf),
    archivedThreads: [],
  },
});
const publishSnapshots = () => {
  for (const [subscriber, environmentId] of configSubscribers) {
    Effect.runSync(Queue.offer(subscriber, configSnapshot(environmentId)));
  }
  if (shellSubscriber !== null) {
    sequence += 1;
    Effect.runSync(Queue.offerAll(shellSubscriber, [shellSnapshot(), { kind: "synchronized" }]));
  }
};
const configSubscribers = new Map<Queue.Queue<ReturnType<typeof configSnapshot>>, EnvironmentId>();
const subscribeConfig = (environmentId: EnvironmentId) =>
  subscribe([configSnapshot(environmentId)], (queue) => {
    configSubscribers.set(queue, environmentId);
    return () => {
      configSubscribers.delete(queue);
    };
  });
let vcsStatusSubscriber: Queue.Queue<VcsStatusStreamEvent> | null = null;

const subscribe = <A>(first: ReadonlyArray<A>, register?: (queue: Queue.Queue<A>) => () => void) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<A>();
      yield* Queue.offerAll(queue, first);
      if (register) {
        const unregister = register(queue);
        yield* Effect.addFinalizer(() => Effect.sync(unregister));
      }
      return Stream.fromQueue(queue);
    }),
  );

type RpcHandler = (input: never, environmentId: EnvironmentId) => unknown;
const handlers: Record<string, RpcHandler> = {
  // Recorded, and accepted only when the scenario asks, since a pending command holds every
  // later command on its thread. Accepted commands' events never arrive.
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
    Effect.suspend(() => {
      dispatched.push(command);
      if (acceptCommands && !holdCommand(command)) {
        if (command.type !== "thread.fork" || shellSubscriber === null)
          return Effect.succeed({ sequence: sequence + 1 });
        const fork: FakeThread = {
          id: command.targetThreadId,
          title: command.title ?? (command.sideChat ? "Side chat" : "Fork"),
          ...(command.sideChat ? { sideChatOf: command.sourceThreadId } : {}),
          runs: [],
          items: [],
        };
        threads = [...threads, fork];
        sequence += 1;
        return Queue.offer(shellSubscriber, {
          kind: "thread.updated",
          sequence,
          location: "active",
          thread: shellOf(fork),
        }).pipe(Effect.as({ sequence }));
      }
      const reply = Deferred.makeUnsafe<never, OrchestrationV2DispatchCommandError>();
      pendingDispatches.push({ command, reply });
      return Deferred.await(reply);
    }),
  [WS_METHODS.subscribeTerminalMetadata]: (_input, environmentId) =>
    subscribe<TerminalMetadataStreamEvent>([{ type: "snapshot", terminals: [] }], (queue) => {
      if (environmentId !== ENVIRONMENT_ID) return () => {};
      terminalMetadataSubscriber = queue;
      return () => {
        if (terminalMetadataSubscriber === queue) terminalMetadataSubscriber = null;
      };
    }),
  [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (_input, environmentId) =>
    subscribe<OrchestrationV2ShellStreamItem>(
      [shellSnapshot(), { kind: "synchronized" }],
      (queue) => {
        if (environmentId !== ENVIRONMENT_ID) return () => {};
        shellSubscriber = queue;
        return () => {
          if (shellSubscriber === queue) shellSubscriber = null;
        };
      },
    ),
  [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: { readonly threadId: ThreadId }) => {
    const thread = threads.find((candidate) => candidate.id === input.threadId);
    if (!thread) return Stream.never;
    return subscribe<OrchestrationV2ThreadStreamItem>(
      [
        { kind: "snapshot", snapshotSequence: sequence, projection: projectionOf(thread) },
        { kind: "synchronized" },
      ],
      (queue) => {
        threadSubscribers.set(thread.id, queue);

        // A replaced subscription closes after its successor registers.
        return () => {
          if (threadSubscribers.get(thread.id) === queue) threadSubscribers.delete(thread.id);
        };
      },
    );
  },
  [ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata]: (input: {
    readonly threadIds: ReadonlyArray<ThreadId>;
  }) =>
    Effect.succeed(
      Object.fromEntries(
        threads
          .filter((thread) => input.threadIds.includes(thread.id) && !thread.deleted)
          .map((thread) => [
            thread.id,
            { title: thread.title, projectId: shellOf(thread).projectId },
          ]),
      ),
    ),
  [ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot]: () =>
    Effect.succeed({
      schemaVersion: 1,
      snapshotSequence: sequence,
      projects,
      threads: threads.filter((thread) => thread.archived).map(shellOf),
    }),
  [ORCHESTRATION_V2_WS_METHODS.getThreadFamily]: (input: { readonly threadId: ThreadId }) => {
    const rootOf = (thread: FakeThread) => parentOf(thread) ?? thread.id;
    const requested = threads.find((candidate) => candidate.id === input.threadId);
    return Effect.succeed({
      snapshotSequence: sequence,
      threads: requested
        ? threads
            .filter((thread) => rootOf(thread) === rootOf(requested) && !thread.archived)
            .map(shellOf)
        : [],
    });
  },
  [WS_METHODS.subscribeVcsStatus]: () =>
    subscribe<VcsStatusStreamEvent>([], (queue) => {
      vcsStatusSubscriber = queue;
      return () => {
        if (vcsStatusSubscriber === queue) vcsStatusSubscriber = null;
      };
    }),
  [WS_METHODS.subscribeServerConfig]: (_input, environmentId) => subscribeConfig(environmentId),
};

const isCall = (answer: unknown): answer is Effect.Effect<unknown, Error> =>
  Effect.isEffect(answer);

/** A lost connection interrupts the calls that wait for their answer. */
const untilDropped = (answer: Effect.Effect<unknown, Error>) =>
  Effect.suspend(() =>
    Effect.raceFirst(answer, Deferred.await(dropped).pipe(Effect.catch(() => Effect.interrupt))),
  );

// Unanswered calls stay pending, like a server that has not replied yet.
const clientOf = (environmentId: EnvironmentId) =>
  new Proxy(handlers, {
    get: (target, method: string) => (input: never) => {
      const handler = target[method];
      if (handler) {
        const answer = handler(input, environmentId);
        return isCall(answer) ? untilDropped(answer) : answer;
      }
      const rpc = WsRpcGroup.requests.get(method);
      return rpc && RpcSchema.isStreamSchema(rpc.successSchema) ? Stream.never : Effect.never;
    },
  }) as unknown as WsRpcProtocolClient;

let dropped = Deferred.makeUnsafe<never, ConnectionAttemptError>();
let isDown = false;

const sessionOf = (environmentId: EnvironmentId): EnvironmentConnectionLease["session"] => ({
  client: clientOf(environmentId),
  initialConfig: Effect.sync(() => serverConfig(environmentId)),
  subscribeServerConfig: () => subscribeConfig(environmentId),
  ready: Effect.void,
  probe: Effect.void,
  inboundFrames: Effect.succeed(0),
  awaitingReply: Effect.succeed(false),
  closed: Effect.suspend(() => Deferred.await(dropped)),
});

/**
 * Stands in for client-runtime's ConnectionDriver: every connection opens the session above, so
 * a second registered machine starts with the same project and threads. Live updates reach only
 * the first machine.
 */
export const fakeDriver = {
  connect: (
    entry: ConnectionCatalogEntry,
  ): Effect.Effect<EnvironmentConnectionLease, ConnectionAttemptError, Scope.Scope> =>
    // Like the real driver, a connection is not up until its session is ready.
    Effect.suspend(() => (isDown ? Effect.never : Effect.void)).pipe(
      Effect.as({
        prepared: {
          environmentId: entry.target.environmentId,
          label: entry.target.label,
          httpBaseUrl: window.location.origin,
          socketUrl: window.location.origin.replace(/^http/, "ws"),
          httpAuthorization: null,
          target: entry.target,
        },
        session: sessionOf(entry.target.environmentId),
        refusedRouteIds: [],
      }),
    ),
  preflight: () => Effect.succeed(true),
  checkHost: () => Effect.succeed<RouteCheck>("unchecked"),
};
export type FakeDriver = typeof fakeDriver;

const realFetch = globalThis.fetch;
// The app polls for its environment from import, before a test installs one. Hold that
// first discovery until then, so it neither asks the dev server nor waits for the next poll.
let releaseFirstDiscovery = () => {};
const firstInstall = new Promise<void>((resolve) => (releaseFirstDiscovery = resolve));
globalThis.fetch = (input, init) =>
  new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname ===
  "/.well-known/t3/environment"
    ? firstInstall.then(() => globalThis.fetch(input, init))
    : realFetch(input, init);
const encodedDescriptor = Schema.encodeSync(ExecutionEnvironmentDescriptor)(
  Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor)(descriptor),
);

/** Serves the environment's HTTP API and these threads until disposed. */
export function installFakeEnvironment(
  fixtures: ReadonlyArray<FakeThread>,
  options?: {
    readonly acceptCommands?: boolean;
    readonly keybindings?: ResolvedKeybindingsConfig;
    readonly extraProjects?: ReadonlyArray<Pick<OrchestrationProjectShell, "id" | "title">>;
    /** Commands left unanswered even when accepting, until `rejectPendingCommand`. */
    readonly holdCommand?: (command: OrchestrationV2Command) => boolean;
    readonly providers?: ReadonlyArray<unknown>;
    readonly settings?: Record<string, unknown>;
    /** The settings of every machine but the first, when they differ. */
    readonly otherSettings?: Record<string, unknown>;
    /** Lets machines link to each other and copy saved keys over a link. */
    readonly linkedMachines?: boolean;
    readonly scratchWorkspaceRoot?: string;
    /** Hosts browser tabs on the server, so a client without the desktop app syncs them. */
    readonly serverBrowser?: boolean;
    /** Keeps settings that apply everywhere, as this version's server does. */
    readonly everywhereSettings?: boolean;
    /** Serves skill folders and instruction files, for Settings. */
    readonly agentFiles?: boolean;
    /** Keeps drafts on a session. */
    readonly sessionDrafts?: boolean;
    /** Sends waiting messages as one: now, or also when the agent is ready. */
    readonly queue?: "send-together" | "join";
    /** The policy of the machine's administrator. */
    readonly managedPolicy?: ServerConfig["managedPolicy"];
    /** Keeps the update pages of sessions. */
    readonly sessionUpdates?: boolean;
    readonly availableEditors?: ServerConfig["availableEditors"];
    readonly hostPressure?: ServerConfig["hostPressure"];
    /** Groups the project with its copy on another machine. */
    readonly repositoryIdentity?: OrchestrationProjectShell["repositoryIdentity"];
  },
): Disposable {
  threads = fixtures;
  const config = makeServerConfig(
    options?.providers ?? [CODEX_PROVIDER],
    fixtures.some((thread) => (thread.issues?.length ?? 0) > 0),
    options?.settings,
    options?.scratchWorkspaceRoot,
  );
  baseServerConfig = {
    ...config,
    environment: {
      ...config.environment,
      capabilities: {
        ...config.environment.capabilities,
        ...(options?.linkedMachines ? { peerLinks: true, peerSettingsSecretCopy: true } : {}),
        ...(options?.serverBrowser ? { serverBrowser: true } : {}),
        ...(options?.everywhereSettings ? { everywhereSettings: true } : {}),
        ...(options?.agentFiles ? { agentFiles: true } : {}),
        ...(options?.sessionDrafts ? { sessionDrafts: true } : {}),
        ...(options?.queue ? { queueSendTogether: true } : {}),
        ...(options?.queue === "join" ? { queueJoin: true } : {}),
        ...(options?.sessionUpdates ? { sessionUpdates: true, sessionUpdateArchive: true } : {}),
      },
    },
    keybindings: options?.keybindings ?? DEFAULT_RESOLVED_KEYBINDINGS,
    ...(options?.managedPolicy ? { managedPolicy: options.managedPolicy } : {}),
    ...(options?.availableEditors ? { availableEditors: options.availableEditors } : {}),
    ...(options?.hostPressure ? { hostPressure: options.hostPressure } : {}),
  };
  otherSettings =
    options?.otherSettings && makeServerConfig([], false, options.otherSettings).settings;
  dispatched = [];
  acceptCommands = options?.acceptCommands === true;
  projects = [
    { ...project, repositoryIdentity: options?.repositoryIdentity ?? null },
    ...(options?.extraProjects ?? []).map((extra) => ({
      ...project,
      ...extra,
      workspaceRoot: `/workspace/${extra.title}`,
    })),
  ];
  publishSnapshots();
  holdCommand = options?.holdCommand ?? (() => false);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== window.location.origin) return realFetch(input, init);
    if (url.pathname === "/.well-known/t3/environment") return json(encodedDescriptor);
    if (url.pathname === "/api/auth/session") {
      return json({
        authenticated: true,
        auth,
        scopes: AuthStandardClientScopes,
        sessionMethod: "browser-session-cookie",
        expiresAt: "2099-01-01T00:00:00.000Z",
      });
    }
    // Snapshot endpoints fall back to the socket, which serves the same fixtures.
    if (/^\/(api|oauth|\.well-known)\//.test(url.pathname)) return json({}, 404);
    return realFetch(input, init);
  };
  releaseFirstDiscovery();
  return {
    [Symbol.dispose]: () => {
      globalThis.fetch = realFetch;
      threads = [];
      baseServerConfig = makeServerConfig([CODEX_PROVIDER]);
      otherSettings = undefined;
      dispatched = [];
      acceptCommands = false;
      projects = [project];
      holdCommand = () => false;
      pendingDispatches = [];
      publishSnapshots();
    },
  };
}

/** Lists these threads instead, as after changes on the server. */
export function replaceThreads(next: ReadonlyArray<FakeThread>): void {
  threads = next;
  publishSnapshots();
}

/** Tells the open thread that it was archived. The list hears of it on its own, first or later. */
export function pushThreadArchived(thread: FakeThread): void {
  pushThreadEvent({
    id: EventId.make(`${thread.id}-archived`),
    type: "thread.archived",
    threadId: thread.id,
    occurredAt: AT,
    payload: projectionOf({ ...thread, archived: true }).thread,
  });
}

/** Delivers a live event to the open thread's subscription, as the server streams one. */
export function pushThreadEvent(event: OrchestrationV2DomainEvent): void {
  const subscriber = threadSubscribers.get(event.threadId);
  if (subscriber === undefined) throw new Error(`No subscription to thread ${event.threadId}`);
  sequence += 1;
  Effect.runSync(Queue.offer(subscriber, { kind: "event", sequence, event }));
}

/** Answers the oldest unanswered command with the server's rejection. */
export async function rejectPendingCommand(message: string): Promise<void> {
  const pending = pendingDispatches.shift();
  if (!pending) throw new Error("No pending command");
  await Effect.runPromise(
    Deferred.fail(
      pending.reply,
      new OrchestrationV2DispatchCommandError({
        commandId: pending.command.commandId,
        commandType: pending.command.type,
        message,
      }),
    ),
  );
}

/** Commands the app dispatched to the environment, oldest first. */
export function dispatchedCommands(): ReadonlyArray<OrchestrationV2Command> {
  return dispatched;
}

/** Cuts every connection, as when the server restarts. None comes back until this is disposed. */
export function dropConnection(): Disposable {
  isDown = true;
  const cut = dropped;
  dropped = Deferred.makeUnsafe();
  Effect.runSync(
    Deferred.fail(cut, {
      _tag: "ConnectionTransientError",
      reason: "transport",
      detail: "The server restarts.",
      message: "The server restarts.",
    } as unknown as ConnectionAttemptError),
  );
  return { [Symbol.dispose]: () => void (isDown = false) };
}

/** Answers one RPC method with `handler` until disposed. */
export function answerRpc(method: string, handler: RpcHandler): Disposable {
  const previous = handlers[method];
  handlers[method] = handler;
  return {
    [Symbol.dispose]: () => {
      if (previous) handlers[method] = previous;
      else delete handlers[method];
    },
  };
}
