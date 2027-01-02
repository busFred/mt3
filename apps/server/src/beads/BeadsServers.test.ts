// oxlint-disable effecttsgo/node-builtin-import -- the tests are skipped, before any runs, where a program is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBookMade, BeadsOwner, BeadsServerMade } from "@t3tools/contracts/beads";
import { EventId, type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import {
  beadsBookId,
  changeBook,
  dropBook,
  noteBook,
  noteServer,
} from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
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
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsServers from "./BeadsServers.ts";
import { readKey } from "./bookKeys.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";
import * as BeadsLayer from "./layer.ts";
import { INIT_FLAGS } from "./parts.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
const find = (program: string, ...args: ReadonlyArray<string>) => {
  const path = NodeChildProcess.spawnSync(isWindows ? "where" : "which", [program], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim();
  if (!path) return null;
  const version = NodeChildProcess.spawnSync(path, args, {
    encoding: "utf8",
    env: { HOME: NodeOS.tmpdir() },
  }).stdout;
  return { path, version };
};
// Nothing of whoever runs this is opened: only the programs are theirs.
const bd = find("bd", "version")?.path ?? "";
const dolt = find("dolt", "version");
const canRun = bd !== "" && dolt?.version.includes(Dolt.DOLT_VERSION) === true && !isWindows;

const garden = ProjectId.make("garden");
const initAbove = ["init", ...INIT_FLAGS, "--prefix=above", "--database=above"];
const quiet = () => Effect.void;
const spring: BeadsOwner = { kind: "group", id: "spring", name: "Spring work" };

const freePort = Effect.callback<number>((resume) => {
  const server = NodeNet.createServer();
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    server.close(() => resume(Effect.succeed(port)));
  });
});

/** All that the machines of a test log and answer, in which no key may stand. */
const makeWitness = () => {
  const seen: Array<string> = [];
  const logger = Logger.make((options) => {
    seen.push(Logger.formatJson.log(options));
  });
  return {
    seen,
    layer: Logger.layer([logger]),
    /** Notes an answer or an error as the app gets it. */
    saw: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.tap((answer) => Effect.sync(() => seen.push(JSON.stringify(answer) ?? ""))),
        Effect.tapError((error) => Effect.sync(() => seen.push(JSON.stringify(error)))),
      ),
  };
};

/** The links between the machines of one test; a machine that is off is not in it. */
type Links = Map<EnvironmentId, BeadsKeys.BeadsKeys["Service"]["receive"]>;

/** A machine of its own with one project, whose folder is a repository. */
const makeMachine = Effect.fn(function* (links: Links, witness: ReturnType<typeof makeWitness>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  yield* fs.makeDirectory(at(".local", "bin"), { recursive: true });
  yield* fs.symlink(bd, at(".local", "bin", "bd"));
  yield* fs.makeDirectory(at("t3", "tools", "dolt", Dolt.DOLT_VERSION), { recursive: true });
  yield* fs.symlink(dolt!.path, at("t3", "tools", "dolt", Dolt.DOLT_VERSION, "dolt"));
  yield* fs.makeDirectory(at("garden"));
  const own = {
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: (yield* HostProcess.Environment).PATH,
    HOME: home,
  };
  /** As an agent runs it in that folder. */
  const run = Effect.fn(function* (command: string, folder: string, ...args: Array<string>) {
    const output = yield* runner.run({ command, args, cwd: folder, env: own }).pipe(Effect.orDie);
    return { code: Number(output.code), text: `${output.stdout}${output.stderr}`.trim() };
  });
  yield* run("git", at("garden"), "init", "--quiet");
  yield* run("git", at("garden"), "remote", "add", "origin", "https://example.invalid/me/it.git");

  const linkTo = (self: () => EnvironmentId): (typeof BeadsKeys.BeadsKeyLinks)["Service"] => ({
    machines: Effect.sync(() => [...links.keys()].filter((machine) => machine !== self())),
    send: (machine, request) =>
      Effect.suspend((): Effect.Effect<BeadsKeys.KeySent> => {
        const receive = links.get(machine);
        return receive === undefined || (request.kind !== "want" && request.kind !== "give")
          ? Effect.succeed({ outcome: "unsent", reason: "unreachable" })
          : receive(self(), request);
      }),
  });
  let id: EnvironmentId;
  const layer = BeadsLayer.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ServerSettings.ServerSettingsService.layerTest(),
        ProcessRunner.layer,
        Layer.succeed(PrivateRepositories.PrivateRepositories, {
          check: () => Effect.void,
          make: Effect.succeed,
        }),
        ServerEnvironment.layerIdentity,
        RepositoryIdentityResolver.layer.pipe(Layer.provide(ProcessRunner.layer)),
        Layer.merge(ProjectStore.layer, ProjectionStore.layer).pipe(
          Layer.provide(NodeCrypto.layerDigest),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ).pipe(
        Layer.provide(NodeCrypto.layerSecureRandom),
        Layer.provideMerge(ServerConfig.ServerConfig.layerTest(home, at("t3"))),
        Layer.provideMerge(Layer.succeed(HostProcess.Environment, own)),
        // The machines of a test are one computer, where the server answers each.
        Layer.provideMerge(Layer.succeed(LoopbackHost, () => false)),
        Layer.provideMerge(
          Layer.succeed(
            BeadsKeys.BeadsKeyLinks,
            linkTo(() => id),
          ),
        ),
        Layer.provideMerge(witness.layer),
      ),
    ),
    Layer.fresh,
  );
  const start = Effect.gen(function* () {
    const services = yield* Layer.build(layer);
    const books = Context.get(services, BeadsBooks.BeadsBooks);
    const beads = Context.get(services, Beads.Beads);
    const settings = Context.get(services, ServerSettings.ServerSettingsService);
    const keys = Context.get(services, BeadsKeys.BeadsKeys);
    const projects = Context.get(services, ProjectStore.ProjectStoreV2);
    const now = "2027-01-01T00:00:00.000Z";
    yield* projects.apply({
      sequence: 1,
      eventId: EventId.make("garden-created"),
      aggregateKind: "project",
      aggregateId: garden,
      occurredAt: now,
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId: garden,
        title: "Garden plan",
        workspaceRoot: at("garden"),
        defaultModelSelection: null,
        scripts: [],
        createdAt: now,
        updatedAt: now,
      },
    });
    const machineId = yield* books.machineId;
    id = machineId;
    links.set(machineId, keys.receive);
    const [project] = yield* books.projects;
    const owner: BeadsOwner = {
      kind: "project",
      key: project!.key,
      name: "Garden plan",
      copies: [{ machine: machineId, projectId: garden }],
    };
    return {
      machineId,
      owner,
      beads,
      keys,
      settings,
      books,
      servers: Context.get(services, BeadsServers.BeadsServers),
      dolt: Context.get(services, Dolt.Dolt),
      own: Context.get(services, DoltServer.DoltServer),
      overview: Effect.map(Stream.runHead(beads.overview), Option.getOrThrow),
    };
  });
  return {
    at,
    start,
    run,
    bd: (folder: string, ...args: Array<string>) => run(bd, folder, ...args),
    keyIn: (folder: string) => Effect.map(readKey(folder), (key) => key && Redacted.value(key)),
  };
});

type Started = Effect.Success<Effect.Success<ReturnType<typeof makeMachine>>["start"]>;

/** What the app does: writes an entry, which travels to every machine. */
const makeEntries = (machines: ReadonlyArray<Started>) => {
  let everywhere: EverywhereSettings = {};
  let now = Date.parse("2027-01-01T00:00:00.000Z");
  const write = (change: (entries: EverywhereSettings, now: number) => EverywhereSettings) =>
    Effect.suspend(() => {
      everywhere = change(everywhere, ++now);
      return Effect.forEach(machines, ({ settings }) => settings.updateSettings({ everywhere }));
    });
  return {
    write,
    noteServer: ({ id, server }: BeadsServerMade) =>
      write((entries, now) => noteServer(entries, id, server, now)),
    noteBook: ({ book }: BeadsBookMade) => write((entries, now) => noteBook(entries, book, now)),
    text: () => JSON.stringify(everywhere),
  };
};

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsServers", (it) => {
  it.effect.skipIf(!canRun)("gives each book a login of its own, and machines only its key", () => {
    const witness = makeWitness();
    const { saw } = witness;
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const links: Links = new Map();
      const keeperMachine = yield* makeMachine(links, witness);
      const laptopMachine = yield* makeMachine(links, witness);
      const keeper = yield* keeperMachine.start;
      const laptop = yield* laptopMachine.start;
      const entries = makeEntries([keeper, laptop]);
      const port = yield* freePort;

      const made = yield* saw(
        keeper.servers.run({ name: "Home", reach: "machine", port, copies: "none" }, quiet),
      );
      yield* entries.noteServer(made);
      const admin = yield* keeper.own.admin;
      const asAdminWith = (key: string) =>
        keeper.dolt.ask({ ...admin, key: Redacted.make(key) }, ["SELECT 1"]);
      yield* saw(Effect.flip(asAdminWith("")));
      yield* saw(Effect.flip(asAdminWith("wrong")));

      const place = { kind: "server", serverId: made.id } as const;
      const { owner } = keeper;
      const names = { owner, database: "garden-plan", prefix: "garden", place };
      const gardenBook = yield* saw(keeper.beads.setUp(names, quiet));
      yield* entries.noteBook(gardenBook);
      const springNames = { owner: spring, database: "spring-work", prefix: "spring", place };
      const springBook = yield* saw(keeper.beads.setUp(springNames, quiet));
      yield* entries.noteBook(springBook);
      const gardenId = beadsBookId(owner);
      const folder = keeperMachine.at("garden");
      assert.strictEqual((yield* keeperMachine.bd(folder, "create", "Water the beans")).code, 0);
      assert.strictEqual(
        (yield* keeperMachine.run("git", folder, "status", "--porcelain")).text,
        "",
      );
      assert.deepStrictEqual(
        (yield* saw(keeper.overview)).books.map(({ state, problem }) => ({ state, problem })),
        [
          { state: "ready", problem: null },
          { state: "ready", problem: null },
        ],
      );

      // One login reaches nothing of the other.
      const firstKey = (yield* keeperMachine.keyIn(folder))!;
      const login = { ...admin, user: "garden-plan", key: Redacted.make(firstKey) };
      yield* keeper.dolt.ask(login, ["SELECT * FROM `garden-plan`.issues"]);
      for (const statement of [
        "SELECT * FROM `spring-work`.issues",
        "DROP DATABASE `spring-work`",
        "CREATE DATABASE `other`",
        "SELECT * FROM mysql.user",
      ]) {
        const refused = yield* saw(Effect.flip(keeper.dolt.ask(login, [statement])));
        assert.match(refused.message, /denied/, statement);
      }

      // Another machine gets the key by itself, and only while it takes part.
      const without = (machines: ReadonlyArray<string>) =>
        entries.write((all, now) =>
          changeBook(all, gardenId, { fact: "without", value: machines }, now),
        );
      yield* without([laptop.machineId]);
      const want = {
        kind: "want",
        bookId: gardenId,
        serverId: made.id,
        machine: laptop.machineId,
      } as const;
      assert.deepStrictEqual(yield* saw(keeper.keys.receive(laptop.machineId, want)), {
        outcome: "refused",
        reason: "takes_no_part",
      });
      assert.deepStrictEqual(
        yield* saw(keeper.keys.receive(keeper.machineId, want)),
        { outcome: "refused", reason: "not_own_machine" },
        "a machine asks only for itself",
      );
      yield* without([]);
      const laptopBook = Effect.map(saw(laptop.overview), ({ books }) =>
        books.find(({ bookId }) => bookId === gardenId),
      );
      assert.strictEqual((yield* laptopBook)?.state, "missing");
      const other = laptopMachine.at("garden");
      yield* saw(laptop.beads.connect(gardenId, quiet));
      assert.deepInclude(yield* laptopBook, {
        state: "ready",
        counts: { entries: 1, facts: 0 },
      });
      assert.strictEqual(yield* laptopMachine.keyIn(other), firstKey);
      const { mode } = yield* fs.stat(laptopMachine.at("garden", ".beads", ".env"));
      assert.strictEqual(mode & 0o777, 0o600);
      assert.strictEqual(
        (yield* laptopMachine.run("git", other, "status", "--porcelain")).text,
        "",
      );

      // A new key while the laptop is off: the old one is worth nothing at once.
      const receive = links.get(laptop.machineId)!;
      links.set(laptop.machineId, () =>
        Effect.succeed({ outcome: "refused", reason: "failed" } as const),
      );
      const record = {
        ...gardenBook.book,
        id: gardenId,
        without: new Set<string>(),
        send: "turn",
        gone: null,
      } as const;
      const given = yield* saw(keeper.servers.replaceKey(record));
      assert.deepStrictEqual(given.machines, [
        { machine: keeper.machineId, hasKey: true },
        { machine: laptop.machineId, hasKey: false },
      ]);
      yield* saw(Effect.flip(keeper.dolt.ask(login, ["SELECT 1"])));
      assert.strictEqual((yield* laptopBook)?.state, "trouble");
      assert.match((yield* keeperMachine.bd(folder, "list")).text, /Water the beans/);
      links.set(laptop.machineId, receive);
      yield* saw(keeper.servers.giveKey(record, laptop.machineId));
      assert.strictEqual((yield* laptopBook)?.state, "ready");

      // Another address reaches the folders that were connected to the old one.
      const moved = yield* saw(keeper.servers.change({ serverId: made.id, port: yield* freePort }));
      const isBack = yield* Stream.toPull(laptop.beads.overview);
      yield* isBack;
      yield* entries.noteServer(moved);
      let after = yield* isBack;
      while (after[0].books.some(({ state }) => state === "trouble")) after = yield* isBack;
      assert.match((yield* laptopMachine.bd(other, "list")).text, /Water the beans/);

      const state = yield* saw(keeper.servers.state(made.id));
      assert.deepStrictEqual(
        state.databases.map(({ name, bookId, entries }) => ({ name, bookId, entries })),
        [
          { name: "garden-plan", bookId: gardenId, entries: 1 },
          { name: "spring-work", bookId: beadsBookId(spring), entries: 0 },
        ],
      );
      assert.deepStrictEqual(state.copies, { every: "none", folder: null, bytes: 0 });

      // Stopping takes the connection away and leaves the notes.
      yield* saw(Effect.flip(keeper.servers.remove(made.id)));
      const laptopChanges = yield* Stream.toPull(yield* laptop.books.changes);
      yield* without([laptop.machineId]);
      while ((yield* laptopMachine.keyIn(laptopMachine.at("garden"))) !== null)
        yield* laptopChanges;
      yield* keeperMachine.bd(keeperMachine.at(), ...initAbove);
      yield* saw(keeper.beads.stop(gardenId));
      assert.isNull(yield* keeperMachine.keyIn(folder));
      // An agent that still knows the folder writes nowhere, and not into the list above either.
      const late = yield* keeperMachine.bd(folder, "create", "Too late");
      assert.notStrictEqual(late.code, 0);
      assert.match((yield* keeperMachine.bd(keeperMachine.at(), "list")).text, /No issues/);
      yield* entries.write((all, now) => dropBook(all, gardenId, now));
      yield* saw(keeper.beads.setUp(names, quiet));
      assert.match((yield* keeperMachine.bd(folder, "list")).text, /Water the beans/);
      const taken = { ...names, owner: { ...spring, id: "other" } };
      assert.strictEqual(
        (yield* saw(Effect.flip(keeper.beads.setUp(taken, quiet)))).failure,
        "exists",
      );

      // No key anywhere but where it belongs.
      const lastKey = (yield* keeperMachine.keyIn(folder))!;
      assert.notStrictEqual(lastKey, firstKey);
      const log = yield* fs.readFileString(
        keeperMachine.at("t3", "userdata", "logs", "beads-server.log"),
      );
      const all = [...witness.seen, entries.text(), log].join("\n");
      assert.include(all, "was sent to another");
      for (const key of [firstKey, lastKey, Redacted.value(admin.key)]) {
        assert.isAbove(key.length, 30);
        assert.notInclude(all, key);
      }
    }).pipe(Effect.scoped, Effect.provide(witness.layer));
  });

  it.effect.skipIf(!canRun)(
    "keeps notes through a restart, and leaves what the user connected",
    () => {
      const witness = makeWitness();
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const links: Links = new Map();
        const keeperMachine = yield* makeMachine(links, witness);
        const handMachine = yield* makeMachine(links, witness);
        const port = yield* freePort;
        const folder = keeperMachine.at("garden");
        const names = { database: "garden-plan", prefix: "garden" };
        const made = yield* Effect.gen(function* () {
          const keeper = yield* keeperMachine.start;
          const entries = makeEntries([keeper]);
          const input = { name: "Home", reach: "machine", port, copies: "daily" } as const;
          const server = yield* keeper.servers.run(input, quiet);
          yield* entries.noteServer(server);
          const place = { kind: "server", serverId: server.id } as const;
          yield* keeper.beads.setUp({ owner: keeper.owner, ...names, place }, quiet);
          yield* keeperMachine.bd(folder, "create", "Water the beans");
          return server;
        }).pipe(Effect.scoped);
        const off = yield* keeperMachine.bd(folder, "list");
        assert.notStrictEqual(off.code, 0);
        assert.match(off.text, /unreachable/);
        assert.isFalse(yield* fs.exists(keeperMachine.at("garden", ".beads", "embeddeddolt")));

        // What a killed mt3 leaves behind: a server with its data and the port.
        const root = keeperMachine.at("t3", "userdata", "beads-server");
        const left = NodeChildProcess.spawn(
          dolt!.path,
          ["sql-server", "--config", `${root}/server.yaml`],
          { cwd: `${root}/data`, env: { HOME: keeperMachine.at("t3") }, stdio: "pipe" },
        );
        const hasEnded = new Promise<void>((resolve) => left.once("exit", () => resolve()));
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              const look = (text: Buffer) => `${text}`.includes("Starting server") && resolve();
              left.stdout.on("data", look);
              left.stderr.on("data", look);
            }),
        );
        const keeper = yield* keeperMachine.start;
        const hand = yield* handMachine.start;
        const entries = makeEntries([keeper, hand]);
        yield* entries.noteServer(made);
        const running = yield* Stream.toPull(
          Stream.concat(Stream.make(undefined), yield* keeper.books.changes),
        );
        while ((yield* keeper.servers.state(made.id)).problem !== null) yield* running;
        yield* Effect.promise(() => hasEnded);
        assert.match((yield* keeperMachine.bd(folder, "list")).text, /Water the beans/);

        // Connected by hand with a login of the user's own, and with a line of theirs beside the key.
        const admin = yield* keeper.own.admin;
        yield* keeper.dolt.ask(admin, [
          "CREATE USER 'hand'@'%' IDENTIFIED BY 'by-hand-key'",
          "GRANT ALL ON `garden-plan`.* TO 'hand'@'%'",
        ]);
        const other = handMachine.at("garden");
        const init = yield* handMachine.run(
          "env",
          other,
          "BEADS_DOLT_PASSWORD=by-hand-key",
          bd,
          "init",
          ...INIT_FLAGS,
          "--server",
          "--external",
          "--server-host=127.0.0.1",
          `--server-port=${port}`,
          "--server-user=hand",
          "--database=garden-plan",
          "--prefix=garden",
        );
        assert.strictEqual(init.code, 0, init.text);
        const envFile = handMachine.at("garden", ".beads", ".env");
        yield* fs.writeFileString(envFile, "BEADS_DOLT_PASSWORD='by-hand-key'\nMINE=1\n");
        const metadataFile = handMachine.at("garden", ".beads", "metadata.json");
        const before = [yield* fs.readFileString(envFile), yield* fs.readFileString(metadataFile)];
        yield* entries.write((all, now) => noteServer(all, made.id, undefined, now));
        const takenOver = yield* hand.beads.takeOver({ owner: hand.owner, folder: other });
        assert.deepInclude(takenOver.book, names);
        assert.deepInclude(takenOver.server?.server, { host: "127.0.0.1", port, isRunHere: false });
        yield* entries.noteServer(takenOver.server!);
        yield* entries.noteBook(takenOver);
        const bookId = beadsBookId(hand.owner);
        assert.strictEqual((yield* hand.overview).books[0]?.state, "ready");
        const record = { ...takenOver.book, id: bookId, without: new Set<string>() };
        const rest = { send: "turn", gone: null } as const;
        const unseen = yield* hand.servers.state(takenOver.server!.id);
        assert.strictEqual(unseen.problem?.kind, "noMainKey");
        assert.isNull(unseen.bytes);
        const refusal = yield* Effect.flip(hand.servers.replaceKey({ ...record, ...rest }));
        assert.match(refusal.message, /connected by hand/);
        // The same notes, connected by hand in a second folder.
        const second = handMachine.at("second");
        yield* fs.copy(other, second);
        const twice = yield* Effect.flip(hand.beads.takeOver({ owner: spring, folder: second }));
        assert.match(twice.message, /notes of Garden plan already/);
        yield* hand.beads.stop(bookId);
        assert.deepStrictEqual(before, [
          yield* fs.readFileString(envFile),
          yield* fs.readFileString(metadataFile),
        ]);

        // Notes on a machine's own disk are never covered by a connection.
        yield* fs.remove(handMachine.at("garden", ".beads"), { recursive: true });
        yield* handMachine.bd(other, "init", ...INIT_FLAGS, "--prefix=mine", "--database=mine");
        yield* handMachine.bd(other, "create", "Only here");
        const refused = yield* Effect.flip(hand.beads.connect(bookId, quiet));
        assert.strictEqual(refused.failure, "exists");
        assert.match((yield* handMachine.bd(other, "list")).text, /Only here/);

        const copies = keeperMachine.at("t3", "userdata", "beads-server", "copies");
        assert.strictEqual((yield* keeper.own.copies).every, "daily");
        assert.isAbove((yield* fs.readDirectory(copies)).length, 0);
      }).pipe(Effect.scoped, Effect.provide(witness.layer));
    },
  );
});
