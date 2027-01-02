// oxlint-disable effecttsgo/node-builtin-import -- the tests are skipped, before any runs, where a program is missing
/** Machines of a test, each with a home of its own, the real `bd` and, for servers, the real Dolt. */
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert } from "@effect/vitest";
import { type BeadsBook, BeadsError, type BeadsOwner } from "@t3tools/contracts/beads";
import { EventId, type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkBeadsKeyRequest } from "@t3tools/contracts/beadsKey";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { beadsBookId, noteBook } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { LoopbackHost } from "../peer/PeerLinks.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsKeeper from "./BeadsKeeper.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as Dolt from "./Dolt.ts";
import * as BeadsLayer from "./layer.ts";
import { readRecords, type Records } from "./noteRecords.ts";
import { INIT_FLAGS } from "./parts.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
const find = (program: string) =>
  NodeChildProcess.spawnSync(isWindows ? "where" : "which", [program], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim() ?? "";
// Nothing of whoever runs this is opened: only the programs are theirs.
export const bd = find("bd");
const dolt = find("dolt");
/** Whether a test can run a server. */
export const canServe =
  bd !== "" &&
  dolt !== "" &&
  !isWindows &&
  NodeChildProcess.spawnSync(dolt, ["version"], {
    encoding: "utf8",
    env: { HOME: NodeOS.tmpdir() },
  }).stdout.includes(Dolt.DOLT_VERSION);

export const NOW = "2027-01-01T00:00:00.000Z";
export const quiet = () => Effect.void;
export const failed = (message: string) => new BeadsError({ failure: "failed", message });
const readId = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);

const readCommits = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ CommitHash: Schema.String }))),
);

export const freePort = Effect.callback<number>((resume) => {
  const server = NodeNet.createServer();
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    server.close(() => resume(Effect.succeed(port)));
  });
});

/** What the machines of a test share. */
export const makeWorld = Effect.fn(function* () {
  const fs = yield* FileSystem.FileSystem;
  const remotes = yield* fs.makeTempDirectoryScoped({ prefix: "beads-remotes-" });
  return {
    remotes,
    /** The links between them; a machine that is off is not in it. */
    links: new Map<
      EnvironmentId,
      (
        from: EnvironmentId,
        request: PeerLinkBeadsKeyRequest,
      ) => ReturnType<BeadsKeys.BeadsKeys["Service"]["receive"]>
    >(),
    /** What the host of a repository does when it is asked, such as saying no. */
    onCheck: (_url: string): Effect.Effect<void, BeadsError> => Effect.void,
  };
});
export type World = Effect.Success<ReturnType<typeof makeWorld>>;

/** A machine of its own. */
export const makeMachine = Effect.fn(function* (shared?: World, isLoopback = () => false) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const world = shared ?? (yield* makeWorld());
  const runner = yield* ProcessRunner.make();
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-move-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  yield* fs.makeDirectory(at(".local", "bin"), { recursive: true });
  yield* fs.symlink(bd, at(".local", "bin", "bd"));
  if (dolt !== "") {
    yield* fs.makeDirectory(at("t3", "tools", "dolt", Dolt.DOLT_VERSION), { recursive: true });
    yield* fs.symlink(dolt, at("t3", "tools", "dolt", Dolt.DOLT_VERSION, "dolt"));
  }
  const environment: NodeJS.ProcessEnv = {
    // The runner adds what this process has.
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: (yield* HostProcess.Environment).PATH,
    HOME: home,
    // Tells its makers nothing.
    BD_DISABLE_METRICS: "1",
  };
  /** As an agent runs it in that folder, without a word from mt3. */
  const attempt = Effect.fn(function* (
    folder: string,
    args: ReadonlyArray<string>,
    actor = "Somebody",
    own: NodeJS.ProcessEnv = {},
  ) {
    const { code, stdout, stderr } = yield* runner
      .run({
        command: bd,
        args,
        cwd: folder,
        env: { ...environment, BEADS_ACTOR: actor, ...own },
        timeoutBehavior: "timedOutResult",
      })
      .pipe(Effect.orDie);
    return { isDone: Number(code) === 0, stdout: stdout.trim(), stderr };
  });
  const run = Effect.fn(function* (folder: string, args: ReadonlyArray<string>, actor?: string) {
    const output = yield* attempt(folder, args, actor);
    assert.isTrue(output.isDone, `${args.join(" ")}: ${output.stderr}`);
    return output.stdout;
  });
  const create = (folder: string, args: ReadonlyArray<string>, actor?: string) =>
    Effect.map(run(folder, ["create", ...args, "--json"], actor), (said) => readId(said).id);
  const init = Effect.fn(function* (folder: string, prefix: string) {
    const args = ["init", ...INIT_FLAGS, "--database", prefix, "--prefix", prefix];
    // Or bd takes the list above.
    const { isDone, stderr } = yield* attempt(folder, args, "Somebody", {
      BEADS_DIR: path.join(folder, ".beads"),
    });
    assert.isTrue(isDone, stderr);
  });
  const notes = (folder: string) =>
    Effect.flatMap(run(folder, ["--readonly", "export", "--all"]), readRecords);
  const repositories = Layer.succeed(PrivateRepositories.PrivateRepositories, {
    check: (url) => world.onCheck(url),
    make: Effect.fn(function* (name) {
      const folder = path.join(world.remotes, `${name}.git`);
      yield* runner
        .run({ command: "git", args: ["init", "--quiet", "--bare", folder], cwd: world.remotes })
        .pipe(Effect.orDie);
      return NodeURL.pathToFileURL(folder).href;
    }),
  });
  let id: EnvironmentId | undefined;
  const links: (typeof BeadsKeys.BeadsKeyLinks)["Service"] = {
    machines: Effect.sync(() => [...world.links.keys()].filter((machine) => machine !== id)),
    send: (machine, request) =>
      Effect.suspend((): Effect.Effect<BeadsKeys.KeySent> => {
        const receive = world.links.get(machine);
        // As after a real start, when a machine knows its links a little later.
        return receive === undefined || id === undefined
          ? Effect.succeed({ outcome: "unsent", reason: "unreachable" })
          : receive(id, request);
      }),
  };
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      const keys = yield* BeadsKeys.BeadsKeys;
      const keeper = yield* BeadsKeeper.BeadsKeeper;
      const machineId = yield* (yield* BeadsBooks.BeadsBooks).machineId;
      id = machineId;
      world.links.set(machineId, (from, request) =>
        request.kind === "want" || request.kind === "give"
          ? keys.receive(from, request)
          : keeper.receive(from, request),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => world.links.delete(machineId)));
    }),
  ).pipe(
    Layer.provideMerge(BeadsLayer.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerSettings.ServerSettingsService.layerTest(),
        ProcessRunner.layer,
        repositories,
        ServerEnvironment.layerIdentity,
        RepositoryIdentityResolver.layer.pipe(Layer.provide(ProcessRunner.layer)),
        Layer.merge(ProjectStore.layer, ProjectionStore.layer).pipe(
          Layer.provide(NodeCrypto.layerDigest),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ).pipe(
        Layer.provide(NodeCrypto.layerSecureRandom),
        Layer.provideMerge(ServerConfig.ServerConfig.layerTest(home, at("t3"))),
        Layer.provideMerge(Layer.succeed(HostProcess.Environment, environment)),
        // The machines of a test are one computer, where a server answers each.
        Layer.provideMerge(Layer.succeed(LoopbackHost, isLoopback)),
        Layer.provideMerge(Layer.succeed(BeadsKeys.BeadsKeyLinks, links)),
      ),
    ),
    Layer.fresh,
  );
  return { home, at, attempt, run, create, init, notes, layer, world };
});
export type Machine = Effect.Success<ReturnType<typeof makeMachine>>;

/** A project with a repository of its own and the owner as the app names it. */
export const addProject = Effect.fn(function* (machine: Machine, name: string) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projectId = ProjectId.make(name);
  const fs = yield* FileSystem.FileSystem;
  const runner = yield* ProcessRunner.ProcessRunner;
  const folder = machine.at(name);
  yield* fs.makeDirectory(folder);
  yield* runner.run({ command: "git", args: ["init", "--quiet"], cwd: folder });
  yield* projects.apply({
    sequence: (yield* projects.list()).length + 1,
    eventId: EventId.make(`${name}-created`),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: NOW,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: name,
      workspaceRoot: folder,
      defaultModelSelection: null,
      scripts: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
  });
  const books = yield* BeadsBooks.BeadsBooks;
  const project = (yield* books.projects).find((one) => one.projectId === projectId)!;
  const owner: BeadsOwner = {
    kind: "project",
    key: project.key,
    name,
    copies: [{ machine: project.machineId as never, projectId }],
  };
  return { owner, folder, bookId: beadsBookId(owner) };
});

/** What the app does with the entries. */
export const changeEntries = Effect.fn(function* (
  change: (entries: EverywhereSettings) => EverywhereSettings,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const { everywhere } = yield* settings.getSettings;
  yield* settings.updateSettings({ everywhere: change(everywhere) });
});
export const note = (book: BeadsBook, at = Date.parse(NOW)) =>
  changeEntries((entries) => noteBook(entries, book, at));

/** Until agents may write again. */
export const settled = Effect.fn(function* <E>(isIt: Effect.Effect<boolean, E>) {
  const books = yield* BeadsBooks.BeadsBooks;
  const changes = yield* books.changes;
  yield* Stream.concat(Stream.make(undefined), changes).pipe(
    Stream.mapEffect(() => isIt),
    Stream.filter((isTrue) => isTrue),
    Stream.runHead,
  );
}, Effect.scoped);

export const commitsOf = (machine: Machine, folder: string, id: string) =>
  Effect.map(machine.run(folder, ["history", id, "--json"]), (said) =>
    readCommits(said).map(({ CommitHash }) => CommitHash),
  );
export const titles = ({ entries }: Records) =>
  [...entries.values()].map(({ title }) => title).sort();
export const names = { database: "garden", prefix: "garden" };
