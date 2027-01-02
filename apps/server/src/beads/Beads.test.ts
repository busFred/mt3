// oxlint-disable effecttsgo/node-builtin-import -- the tests are skipped, before any runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBookMade, BeadsOwner } from "@t3tools/contracts/beads";
import { EventId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { beadsBookId, dropBook, noteBook } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import { connectedPath } from "./connectedServers.ts";
import * as BeadsLayer from "./layer.ts";
import { INIT_FLAGS } from "./parts.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
// The notes of whoever runs this are never opened: only the program is theirs.
const bd =
  NodeChildProcess.spawnSync(isWindows ? "where" : "which", ["bd"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim() ?? "";

const NOW = "2027-01-01T00:00:00.000Z";
const garden = ProjectId.make("garden");
const quiet = () => Effect.void;

/** A machine of its own with one project, a repository that was forked from another one. */
const makeMachine = Effect.fn(function* (program: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  yield* fs.makeDirectory(at(".local", "bin"), { recursive: true });
  yield* fs.symlink(program, at(".local", "bin", "bd"));
  yield* fs.makeDirectory(at("garden"));
  const own = {
    // The runner adds what this process has.
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: (yield* HostProcess.Environment).PATH,
    HOME: home,
    // Tells its makers nothing.
    BD_DISABLE_METRICS: "1",
  };
  const environment: NodeJS.ProcessEnv = {
    ...own,
    // A shell's own, which would win over the list's folder.
    BEADS_DIR: at("other", ".beads"),
    BD_ALLOW_MIGRATE: "1",
  };
  /** As an agent runs it in that folder. */
  const run = Effect.fn(function* (command: string, folder: string, ...args: Array<string>) {
    const output = yield* runner.run({ command, args, cwd: folder, env: own }).pipe(Effect.orDie);
    assert.strictEqual(Number(output.code), 0, `${args.join(" ")}: ${output.stderr}`);
    return output.stdout.trim();
  });
  const git = (...args: Array<string>) =>
    run("git", at("garden"), "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args);
  yield* git("init", "--quiet");
  yield* git("remote", "add", "origin", "https://example.invalid/me/garden.git");
  yield* git("remote", "add", "upstream", "https://example.invalid/them/garden.git");
  yield* git("commit", "--quiet", "--allow-empty", "--message=start");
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
        Layer.provideMerge(Layer.succeed(HostProcess.Environment, environment)),
      ),
    ),
  );
  return {
    at,
    git,
    layer,
    bd: (folder: string, ...args: Array<string>) => run(program, folder, ...args),
  };
});

/** The owner as the app names it. */
const addProject = Effect.fn(function* (folder: string) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  yield* projects.apply({
    sequence: 1,
    eventId: EventId.make("garden-created"),
    aggregateKind: "project",
    aggregateId: garden,
    occurredAt: NOW,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId: garden,
      title: "Garden plan",
      workspaceRoot: folder,
      defaultModelSelection: null,
      scripts: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
  });
  const books = yield* BeadsBooks.BeadsBooks;
  const [project] = yield* books.projects;
  const machineId = yield* books.machineId;
  const owner: BeadsOwner = {
    kind: "project",
    key: project!.key,
    name: "Garden plan",
    copies: [{ machine: machineId, projectId: garden }],
  };
  return { owner, machineId, bookId: beadsBookId(owner) };
});
const overview = Effect.gen(function* () {
  const beads = yield* Beads.Beads;
  return Option.getOrThrow(yield* Stream.runHead(beads.overview));
});
/** What the app does once a machine has made a book. */
const note = Effect.fn(function* ({ book }: BeadsBookMade) {
  const settings = yield* ServerSettings.ServerSettingsService;
  yield* settings.updateSettings({ everywhere: noteBook({}, book, Date.parse(NOW)) });
});
const readIds = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ id: Schema.String }))),
);
const readId = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);

it.layer(NodeServices.layer, { excludeTestServices: true })("Beads", (it) => {
  it.effect.skipIf(bd === "")("sets up notes that agents find, without a trace in Git", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine(bd);
      const folder = machine.at("garden");
      yield* Effect.gen(function* () {
        const beads = yield* Beads.Beads;
        const { owner, machineId } = yield* addProject(folder);
        const names = { owner, database: "garden-plan", prefix: "garden" };
        const input = { ...names, place: { kind: "machine" } as const };
        const made = yield* beads.setUp(input, quiet);
        const place = { kind: "machine", machine: machineId } as const;
        assert.deepStrictEqual(made.book, { ...names, place });
        yield* note(made);

        const { id } = readId(yield* machine.bd(folder, "create", "Water the beans", "--json"));
        assert.match(id, /^garden-/);
        yield* machine.git("worktree", "add", "--quiet", machine.at("branch"));
        for (const from of [folder, machine.at("branch")]) {
          for (const list of ["list", "ready"]) {
            const entries = readIds(yield* machine.bd(from, list, "--json"));
            assert.deepStrictEqual(
              entries.map((entry) => entry.id),
              [id],
              `bd ${list}, ${from}`,
            );
          }
        }
        assert.isFalse(yield* fs.exists(machine.at(".beads-planning")));
        assert.isFalse(yield* fs.exists(machine.at("other")));
        assert.strictEqual(yield* machine.git("status", "--porcelain"), "");
        assert.strictEqual(yield* machine.git("rev-list", "--count", "HEAD"), "1");
        assert.match(yield* machine.bd(folder, "config", "get", "backup.enabled"), /false/);

        // What is known of connections to servers is no business of notes on this disk.
        const path = yield* Path.Path;
        const saved = connectedPath(path, (yield* ServerConfig.ServerConfig).stateDir);
        yield* fs.makeDirectory(path.dirname(saved), { recursive: true });
        yield* fs.writeFileString(saved, "damaged");
        const { books, found } = yield* overview;
        assert.deepStrictEqual(found, []);
        assert.strictEqual(books[0]?.state, "ready", books[0]?.problem ?? "");
        assert.strictEqual(books[0]?.folder, folder);
        assert.deepStrictEqual(books[0]?.counts, { entries: 1, facts: 0 });

        const again = yield* Effect.flip(beads.setUp(input, quiet));
        assert.strictEqual(again.failure, "exists");
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")("takes over notes it finds as they are, and lets go of them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine(bd);
      // A repository of its own inside the project's folder.
      const folder = machine.at("garden", "own-list");
      yield* machine.git("init", "--quiet", folder);
      const names = ["--prefix", "Beans", "--database", "old_beans"];
      yield* machine.bd(folder, "init", ...INIT_FLAGS, ...names);
      yield* machine.bd(folder, "create", "Water the beans");
      yield* machine.bd(folder, "remember", "--key", "soil", "Beans like it loose");
      const metadata = machine.at("garden", "own-list", ".beads", "metadata.json");
      const before = yield* fs.readFileString(metadata);
      yield* Effect.gen(function* () {
        const beads = yield* Beads.Beads;
        const { owner, bookId } = yield* addProject(machine.at("garden"));
        const list = {
          folder,
          projectId: null,
          kind: "machine",
          prefix: "Beans",
          counts: { entries: 1, facts: 1 },
        } as const;
        assert.deepStrictEqual((yield* overview).found, [list]);
        const made = yield* beads.takeOver({ owner, folder });
        assert.strictEqual(made.book.prefix, "Beans");
        assert.strictEqual(made.book.database, "old_beans");
        yield* note(made);
        const used = yield* overview;
        assert.deepStrictEqual(used.found, []);
        assert.strictEqual(used.books[0]?.folder, folder);
        assert.deepStrictEqual(used.books[0]?.counts, list.counts);
        const group: BeadsOwner = { kind: "group", id: "spring", name: "Spring work" };
        const twice = yield* Effect.flip(beads.takeOver({ owner: group, folder }));
        assert.match(twice.message, /notes of Garden plan already/);

        yield* beads.stop(bookId);
        const settings = yield* ServerSettings.ServerSettingsService;
        const { everywhere } = yield* settings.getSettings;
        const dropped = dropBook(everywhere, bookId, Date.parse(NOW) + 1);
        yield* settings.updateSettings({ everywhere: dropped });
        const after = yield* overview;
        assert.deepStrictEqual(after.books, []);
        assert.deepStrictEqual(after.found, [list]);
        assert.strictEqual(yield* fs.readFileString(metadata), before);

        // Somewhere nobody looks, for a group, and it stays there.
        const away = machine.at("somewhere", "deep", "in", "a disk");
        yield* fs.makeDirectory(machine.at("somewhere", "deep", "in"), { recursive: true });
        yield* fs.copy(folder, away);
        yield* note(yield* beads.takeOver({ owner: group, folder: away }));
        const [ofGroup] = (yield* overview).books;
        assert.deepInclude(ofGroup, { state: "ready", folder: away, counts: list.counts });
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );
});
