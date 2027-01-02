// oxlint-disable effecttsgo/node-builtin-import -- the tests are skipped, before any runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type BeadsBook,
  BeadsError,
  type BeadsNewPlace,
  type BeadsOwner,
} from "@t3tools/contracts/beads";
import { EventId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { beadsBookId, changeBook, noteBook } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BdCli from "./BdCli.ts";
import * as Beads from "./Beads.ts";
import * as BeadsAuthors from "./BeadsAuthors.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsServers from "./BeadsServers.ts";
import { folderBeside, hold, MOVING, swapLists } from "./listSwap.ts";
import { readRecords, type Records } from "./noteRecords.ts";
import { INIT_FLAGS } from "./parts.ts";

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
const quiet = () => Effect.void;
const failed = (message: string) => new BeadsError({ failure: "failed", message });
const readId = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ id: Schema.String })),
);

const readCommits = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ CommitHash: Schema.String }))),
);

/** Git as the move needs it: `setUp` takes along the notes that are in the folder already. */
const gitStandIn = (remotes: string) =>
  Layer.effect(
    BeadsGit.BeadsGit,
    Effect.gen(function* () {
      const cli = yield* BdCli.BdCli;
      const runner = yield* ProcessRunner.ProcessRunner;
      const call = (folder: string, ...args: ReadonlyArray<string>) => cli.write({ folder, args });
      const git = Effect.fn(function* (directory: string, ...args: ReadonlyArray<string>) {
        const named = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
        const output = yield* runner
          .run({ command: "git", args: [...named, ...args], cwd: directory })
          .pipe(Effect.orDie);
        assert.strictEqual(Number(output.code), 0, output.stderr);
        return output.stdout.trim();
      });
      return BeadsGit.BeadsGit.of({
        setUp: Effect.fn(function* ({ owner, database, prefix, place, folder }) {
          const name = place.repository.kind === "new" ? place.repository.name : "";
          if (name === "broken") yield* call(folder, "delete", "garden-lost", "--force");
          if (name === "off") return yield* failed("The other side is off.");
          const directory = `${remotes}/${name}.git`;
          yield* git(remotes, "init", "--quiet", "--bare", directory);
          const tree = yield* git(directory, "write-tree");
          const commit = yield* git(directory, "commit-tree", tree, "-m", "start");
          yield* git(directory, "update-ref", "refs/heads/main", commit);
          const url = `git+file://${directory}`;
          yield* call(folder, "dolt", "remote", "add", "origin", url);
          yield* call(folder, "dolt", "push");
          return { book: { owner, database, prefix, place: { kind: "git", url } } };
        }),
        takeOver: () => failed("not used"),
        connect: Effect.fn(function* ({ place, prefix }, folder) {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.makeDirectory(folder, { recursive: true }).pipe(Effect.orDie);
          const url = place.kind === "git" ? place.url : "";
          const flags = INIT_FLAGS.filter((flag) => flag !== "--no-adopt");
          const list = ["--database", "follows", "--prefix", prefix, "--remote", url];
          yield* call(folder, "init", ...flags, ...list);
        }, Effect.provide(NodeServices.layer)),
        sync: (_book, folder) =>
          call(folder, "dolt", "pull").pipe(
            Effect.andThen(call(folder, "dolt", "push")),
            Effect.as({ syncedAt: NOW, conflicts: 0 }),
          ),
        stateOf: () => Effect.succeed({ conflicts: 0, syncedAt: null, problem: null }),
        stop: () => Effect.void,
      });
    }),
  );

/** A machine of its own. */
const makeMachine = Effect.fn(function* (shared?: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-move-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  yield* fs.makeDirectory(at(".local", "bin"), { recursive: true });
  yield* fs.symlink(bd, at(".local", "bin", "bd"));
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
  yield* fs.makeDirectory(at("remotes"));
  const layer = Beads.layer.pipe(
    Layer.provideMerge(BeadsMove.layer),
    Layer.provideMerge(
      Layer.mergeAll(gitStandIn(shared ?? at("remotes")), BeadsServers.layer, BeadsAuthors.layer),
    ),
    Layer.provideMerge(BeadsBooks.layer),
    Layer.provideMerge(BdCli.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerSettings.ServerSettingsService.layerTest(),
        ProcessRunner.layer,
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
  return { home, at, attempt, run, create, init, notes, layer };
});
type Machine = Effect.Success<ReturnType<typeof makeMachine>>;

/** A project with a repository of its own and the owner as the app names it. */
const addProject = Effect.fn(function* (machine: Machine, name: string) {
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
const changeEntries = Effect.fn(function* (
  change: (entries: EverywhereSettings) => EverywhereSettings,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const { everywhere } = yield* settings.getSettings;
  yield* settings.updateSettings({ everywhere: change(everywhere) });
});
const note = (book: BeadsBook, at = Date.parse(NOW)) =>
  changeEntries((entries) => noteBook(entries, book, at));

/** Until agents may write again. */
const settled = Effect.fn(function* <E>(isIt: Effect.Effect<boolean, E>) {
  const books = yield* BeadsBooks.BeadsBooks;
  const changes = yield* books.changes;
  yield* Stream.concat(Stream.make(undefined), changes).pipe(
    Stream.mapEffect(() => isIt),
    Stream.filter((isTrue) => isTrue),
    Stream.runHead,
  );
}, Effect.scoped);

const commitsOf = (machine: Machine, folder: string, id: string) =>
  Effect.map(machine.run(folder, ["history", id, "--json"]), (said) =>
    readCommits(said).map(({ CommitHash }) => CommitHash),
  );
/** A session of the group, and what it was called before. */
const addSession = Effect.fn(function* ({
  id,
  project,
  title,
  before,
  group = "spring",
}: {
  readonly id: string;
  readonly project: string;
  readonly title: string;
  readonly before?: string;
  readonly group?: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const payload = (name: string) =>
    JSON.stringify({
      title: name,
      lineage: { parentThreadId: null },
      group: group === null ? null : { id: group, name: "Spring work" },
    });
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES (${id}, ${project}, ${title}, 'codex', 'full-access', 'default', ${NOW}, ${NOW},
      ${payload(title)})
  `;
  yield* sql`
    INSERT INTO orchestration_events (
      event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind,
      payload_json, metadata_json
    ) VALUES (${`${id}-created`}, 'thread', ${id}, 1, 'thread.created', ${NOW}, 'user',
      ${payload(before ?? title)}, '{}')
  `;
});
const addCommand = Effect.fn(function* (threadId: string, input: string, output: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${`${threadId}-remember`}, ${threadId}, 1, 'command_execution', 'completed', ${NOW},
      ${JSON.stringify({ input, output })})
  `;
});
const titles = ({ entries }: Records) => [...entries.values()].map(({ title }) => title).sort();
const names = { database: "garden", prefix: "garden" };

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsMove", (it) => {
  it.effect.skipIf(bd === "")(
    "moves notes with their history while agents write, and loses none",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        // Above the project's folder, where a note would land if the project had no list for a moment.
        yield* machine.init(machine.home, "home");
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          const { owner, folder, bookId } = yield* addProject(machine, "garden");
          const { book } = yield* beads.setUp(
            { owner, ...names, place: { kind: "machine" } },
            quiet,
          );
          yield* note(book);
          const beans = yield* machine.create(folder, ["Water the beans", "--labels", "soil,sun"]);
          const peas = yield* machine.create(folder, ["Sow peas", "--deps", `blocks:${beans}`]);
          yield* machine.run(folder, ["comment", beans, "Only in the evening"]);
          yield* machine.run(folder, ["remember", "--key", "soil", "Beans like it loose"]);
          yield* machine.run(folder, ["create", "Look again", "--ephemeral"]);
          yield* machine.run(folder, ["close", peas, "--reason", "Done by hand"]);
          const before = yield* machine.notes(folder);
          const history = yield* commitsOf(machine, folder, beans);

          const isOver = yield* Ref.make(false);
          const agent = yield* Effect.gen(function* () {
            const written: Array<string> = [];
            const refused: Array<string> = [];
            for (let index = 0; !(yield* Ref.get(isOver)); index += 1) {
              const title = `Meanwhile ${index}`;
              const { isDone, stderr } = yield* machine.attempt(folder, ["create", title]);
              if (isDone) written.push(title);
              else refused.push(stderr);
            }
            return { written, refused };
          }).pipe(Effect.forkChild);

          const made = yield* beads.withBook(bookId, (current) =>
            mover.move(
              current,
              { place: { kind: "machine" }, database: "beds", old: "keep" },
              quiet,
            ),
          );
          assert.deepStrictEqual(made.book, { ...book, database: "beds" });
          // Nobody writes before the entry names the new place.
          const early = yield* machine.attempt(folder, ["create", "Too early"]);
          assert.isFalse(early.isDone);
          assert.match(early.stderr, /mt3 is moving these notes/);
          yield* note(made.book, Date.parse(NOW) + 1);
          yield* settled(Effect.map(mover.old, (old) => old.length === 1));
          yield* Ref.set(isOver, true);
          const { written, refused } = yield* Fiber.join(agent);
          assert.isNotEmpty(refused);
          for (const said of refused) assert.match(said, /mt3 is moving these notes/);

          const after = yield* machine.notes(folder);
          assert.deepStrictEqual(titles(after), [...titles(before), ...written].sort());
          assert.deepStrictEqual(
            [...before.entries.keys()].map((id) => after.entries.get(id)),
            [...before.entries.values()],
          );
          assert.deepStrictEqual(after.facts, before.facts);
          const commits = yield* commitsOf(machine, folder, beans);
          assert.deepStrictEqual(commits.slice(-history.length), history);
          assert.deepStrictEqual(titles(yield* machine.notes(machine.home)), []);

          const [old] = yield* mover.old;
          assert.isAbove(old!.bytes, 0);
          const inOld = yield* machine.notes(old!.folder);
          for (const [id, entry] of before.entries) {
            assert.deepStrictEqual(inOld.entries.get(id), entry);
          }
          assert.isFalse((yield* machine.attempt(old!.folder, ["create", "Into the old"])).isDone);
          assert.strictEqual(
            yield* fs.exists(machine.at("garden", ".beads", "MIGRATION-FREEZE")),
            false,
          );
          const notThere = yield* Effect.flip(mover.deleteOld({ bookId, folder }));
          assert.strictEqual(notThere.failure, "not_found");
          yield* mover.deleteOld({ bookId, folder: old!.folder });
          assert.deepStrictEqual(yield* mover.old, []);
          assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")));
          assert.deepStrictEqual(titles(yield* machine.notes(folder)), titles(after));
        }).pipe(Effect.provide(machine.layer));
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")("leaves everything as it was when a move does not work out", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine();
      yield* Effect.gen(function* () {
        const beads = yield* Beads.Beads;
        const mover = yield* BeadsMove.BeadsMove;
        const { owner, folder, bookId } = yield* addProject(machine, "garden");
        const { book } = yield* beads.setUp({ owner, ...names, place: { kind: "machine" } }, quiet);
        yield* note(book);
        yield* machine.run(folder, ["create", "Lost on the way", "--id", "garden-lost"]);
        yield* machine.run(folder, ["remember", "--key", "soil", "Beans like it loose"]);
        // A backup of their own, which bd's way to copy a list would replace.
        yield* machine.run(folder, ["backup", "init", machine.at("backup")]);
        const backup = machine.run(folder, ["backup", "status"]);
        const backupBefore = yield* backup;
        const before = yield* machine.notes(folder);
        const files = yield* fs.readDirectory(machine.at("garden", ".beads"));
        const moveTo = (name: string) =>
          beads
            .withBook(bookId, (current) =>
              mover.move(
                current,
                {
                  place: { kind: "git", repository: { kind: "new", name } },
                  database: "garden",
                  old: "delete",
                },
                quiet,
              ),
            )
            .pipe(Effect.flip);
        assert.match((yield* moveTo("broken")).message, /garden-lost did not arrive the same/);
        assert.match((yield* moveTo("off")).message, /The other side is off/);

        assert.deepStrictEqual(yield* machine.notes(folder), before);
        assert.strictEqual(yield* backup, backupBefore);
        for (const name of files) {
          assert.isTrue(yield* fs.exists(machine.at("garden", ".beads", name)), name);
        }
        assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")));
        assert.deepStrictEqual(yield* mover.old, []);
        yield* machine.run(folder, ["create", "Goes on"]);
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "uses the old notes again after mt3 was stopped while it switched",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        const folder = machine.at("garden");
        yield* fs.makeDirectory(folder);
        yield* machine.init(folder, "garden");
        const copied = machine.at("copied");
        yield* fs.copy(folder, copied);
        yield* machine.run(folder, ["create", "Water the beans"]);
        const before = yield* machine.notes(folder);
        const statePath = machine.at("t3", "userdata", "beads-moves.json");
        yield* fs.makeDirectory(machine.at("t3", "userdata"), { recursive: true });
        for (const stop of ["away", "in", "done"] as const) {
          const fresh = yield* folderBeside(folder, "new");
          const old = yield* folderBeside(folder, "old");
          yield* fs.copy(`${copied}/.beads`, `${fresh}/.beads`);
          yield* hold(folder, MOVING);
          const place = { kind: "machine", machine: "here" };
          const from = { owner: { kind: "group", id: "g", name: "Spring" }, ...names, place };
          const pending = (stage: string) =>
            JSON.stringify({
              moves: { spring: { stage, folder, old, fresh, from, made: from, keepsOld: true } },
              old: [],
              seen: {},
              unsent: {},
              given: {},
            });
          // The process ends right after it noted this, or right before it noted that it was done.
          yield* Effect.ignore(
            swapLists({ folder, old, fresh }, (stage) =>
              stage === "done"
                ? failed("stopped")
                : fs
                    .writeFileString(statePath, pending(stage))
                    .pipe(
                      Effect.orDie,
                      Effect.andThen(stage === stop ? failed("stopped") : Effect.void),
                    ),
            ),
          );
          assert.isFalse((yield* machine.attempt(folder, ["create", "Not now"])).isDone, stop);

          yield* BeadsMove.BeadsMove.pipe(Effect.provide(machine.layer));
          assert.deepStrictEqual(yield* machine.notes(folder), before, stop);
          assert.isFalse(yield* fs.exists(machine.at("garden", ".beads-old")), stop);
        }
        yield* machine.run(folder, ["create", "Goes on"]);
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "goes through Git and back, and brings what another machine had not sent yet",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const remotes = yield* fs.makeTempDirectoryScoped({ prefix: "beads-remotes-" });
        const one = yield* makeMachine(remotes);
        const two = yield* makeMachine(remotes);
        const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
        const bookId = beadsBookId(owner);
        const folder = ({ at }: Machine) => at("t3", "notes", "garden");
        const moveTo = (place: BeadsNewPlace) =>
          Effect.gen(function* () {
            const beads = yield* Beads.Beads;
            const mover = yield* BeadsMove.BeadsMove;
            const { book } = yield* beads.withBook(bookId, (current) =>
              mover.move(current, { place, database: "garden", old: "delete" }, quiet),
            );
            return book;
          });
        const repository = (name: string) =>
          ({ kind: "git", repository: { kind: "new", name } }) as const;
        const isFree = (machine: Machine) =>
          fs
            .exists(`${folder(machine)}/.beads/MIGRATION-FREEZE`)
            .pipe(Effect.map((isHeld) => !isHeld));
        const here = yield* Layer.build(Layer.fresh(one.layer));
        const there = yield* Layer.build(Layer.fresh(two.layer));
        const first = yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const set = yield* beads.setUp({ owner, ...names, place: { kind: "machine" } }, quiet);
          yield* note(set.book);
          yield* one.run(folder(one), ["create", "From one"]);
          const made = yield* moveTo(repository("first"));
          yield* note(made, Date.parse(NOW) + 1);
          yield* settled(isFree(one));
          return made;
        }).pipe(Effect.provide(here));
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const git = yield* BeadsGit.BeadsGit;
          yield* note(first, Date.parse(NOW) + 1);
          yield* beads.connect(bookId, quiet);
          yield* two.run(folder(two), ["create", "From two, sent"]);
          yield* beads.withBook(bookId, (book, at) => git.sync(book, at, quiet));
        }).pipe(Effect.provide(there));
        const second = yield* Effect.gen(function* () {
          const made = yield* moveTo(repository("second"));
          yield* note(made, Date.parse(NOW) + 2);
          yield* settled(isFree(one));
          return made;
        }).pipe(Effect.provide(here));
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          yield* two.run(folder(two), ["create", "From two, not sent"]);
          yield* two.run(folder(two), ["remember", "--key", "soil", "Beans like it loose"]);
          yield* note(second, Date.parse(NOW) + 2);
          yield* settled(Effect.map(mover.old, (old) => old.length === 1));
          const [old] = yield* mover.old;
          yield* beads.connect(bookId, quiet);
          yield* settled(Effect.map(two.notes(folder(two)), (notes) => notes.facts.has("soil")));
          const all = ["From one", "From two, not sent", "From two, sent"];
          assert.deepStrictEqual(titles(yield* two.notes(folder(two))), all);
          assert.deepStrictEqual(titles(yield* two.notes(old!.folder)), all);
        }).pipe(Effect.provide(there));
        yield* Effect.gen(function* () {
          const made = yield* moveTo({ kind: "machine" });
          yield* note(made, Date.parse(NOW) + 3);
          yield* settled(isFree(one));
          assert.match(yield* one.run(folder(one), ["dolt", "remote", "list"]), /No remotes/);
          assert.deepStrictEqual(titles(yield* one.notes(folder(one))), [
            "From one",
            "From two, sent",
          ]);
        }).pipe(Effect.provide(here));
      }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")("leaves a list alone that never was the book's", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine();
      const folder = machine.at("t3", "notes", "garden");
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* machine.init(folder, "garden");
      yield* machine.run(folder, ["create", "Of somebody else"]);
      yield* Effect.gen(function* () {
        const mover = yield* BeadsMove.BeadsMove;
        const books = yield* BeadsBooks.BeadsBooks;
        const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
        for (const [index, url] of ["/first.git", "/second.git"].entries()) {
          yield* note({ owner, ...names, place: { kind: "git", url } }, Date.parse(NOW) + index);
          yield* mover.makeRoom(yield* books.get(beadsBookId(owner)));
        }
        assert.deepStrictEqual(yield* mover.old, []);
        yield* machine.run(folder, ["create", "Goes on"]);
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(bd === "")(
    "gives each open note to the project of the session that wrote it, once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const machine = yield* makeMachine();
        yield* Effect.gen(function* () {
          const beads = yield* Beads.Beads;
          const mover = yield* BeadsMove.BeadsMove;
          const shop = yield* addProject(machine, "shop");
          const paper = yield* addProject(machine, "paper");
          yield* addProject(machine, "blog");
          for (const { owner } of [shop, paper]) {
            const name = owner.name;
            const input = {
              owner,
              database: name,
              prefix: name,
              place: { kind: "machine" },
            } as const;
            yield* note((yield* beads.setUp(input, quiet)).book);
          }
          const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
          const bookId = beadsBookId(owner);
          const made = yield* beads.setUp(
            { owner, database: "spring", prefix: "spring", place: { kind: "machine" } },
            quiet,
          );
          yield* note(made.book);
          const folder = machine.at("t3", "notes", "spring");

          yield* addSession({ id: "a", project: "shop", title: "Checkout", before: "New thread" });
          yield* addSession({ id: "b", project: "paper", title: "Introduction" });
          yield* addSession({ id: "c", project: "blog", title: "News" });
          // Only one of these two wrote to the notes of the group.
          yield* addSession({ id: "d", project: "paper", title: "New thread", group: null });
          yield* addSession({ id: "e", project: "shop", title: "Twice" });
          yield* addSession({ id: "f", project: "shop", title: "Twice" });
          yield* machine.run(folder, ["config", "set", "status.custom", "review:wip"]);
          const total = yield* machine.create(
            folder,
            ["Fix the total", "--labels", "money", "--description", "Off by a cent"],
            "New thread",
          );
          const child = yield* machine.create(folder, ["Add a test", "--parent", total], "a");
          const done = yield* machine.create(folder, ["Look at the bill"], "a");
          yield* machine.run(folder, ["close", done]);
          const intro = yield* machine.create(
            folder,
            ["Shorten it", "--deps", `blocks:${total}`],
            "b",
          );
          yield* machine.run(folder, ["dep", "add", child, done], "a");
          yield* machine.run(folder, ["dep", "add", child, intro], "a");
          yield* machine.run(folder, ["update", intro, "--status", "review"], "b");
          yield* machine.run(folder, ["comment", total, "Seen twice"], "b");
          yield* machine.create(folder, ["Write the news"], "c");
          yield* machine.create(folder, ["Who was it"], "Nobody we know");
          yield* machine.create(folder, ["Which of the two"], "Twice");
          yield* machine.run(folder, ["remember", "--key", "cents", "Round half up"]);
          yield* addCommand(
            "b",
            "bd remember --key cents 'Round half up'",
            "Remembered [cents]: Round half up",
          );
          yield* machine.run(shop.folder, ["remember", "--key", "tax", "Nineteen percent"]);
          yield* machine.run(folder, ["remember", "--key", "tax", "Seven for books"]);
          yield* addCommand("a", "bd remember tax", "Remembered [tax]: Seven for books");
          const before = yield* machine.notes(folder);

          yield* changeEntries((entries) =>
            changeBook(entries, bookId, { fact: "gone", value: "ask" }, Date.parse(NOW) + 1),
          );
          const books = yield* BeadsBooks.BeadsBooks;
          const gone = yield* mover.goneNotes(yield* books.get(bookId));
          assert.deepStrictEqual(
            [...gone.projects].sort((left, right) => (left.projectId < right.projectId ? -1 : 1)),
            [
              { projectId: ProjectId.make("blog"), sessions: ["News"], open: 1, facts: 0 },
              { projectId: ProjectId.make("paper"), sessions: ["Introduction"], open: 1, facts: 1 },
              { projectId: ProjectId.make("shop"), sessions: ["Checkout"], open: 2, facts: 1 },
            ],
          );
          assert.strictEqual(gone.finished, 1);

          const giveAll = beads.withBook(bookId, (book) => mover.give(book, quiet));
          yield* giveAll;
          const inShop = yield* machine.notes(shop.folder);
          const inPaper = yield* machine.notes(paper.folder);
          assert.deepStrictEqual(titles(inShop), ["Add a test", "Fix the total"]);
          assert.deepStrictEqual(titles(inPaper), ["Shorten it"]);
          const [test, fix] = ["Add a test", "Fix the total"].map((title) =>
            [...inShop.entries.values()].find((entry) => entry.title === title),
          );
          const [shorter] = inPaper.entries.values();
          assert.match(fix!.id, /^shop-/);
          assert.strictEqual(test!.id, `${fix!.id}.1`);
          assert.deepStrictEqual(fix!.labels, ["money"]);
          assert.strictEqual(fix!.created_by, "New thread");
          assert.deepStrictEqual(
            fix!.comments?.map(({ author, text }) => [author, text]),
            [["b", "Seen twice"]],
          );
          assert.deepStrictEqual(
            test!.dependencies?.map(({ depends_on_id: other }) => other),
            [fix!.id],
          );
          assert.include(test!.notes, `there called ${child}.`);
          assert.include(test!.notes, `Waits for ${done}, Look at the bill: finished`);
          assert.include(
            test!.notes,
            `Waits for ${intro}, Shorten it: now ${shorter!.id} in the notes of paper.`,
          );
          assert.strictEqual(shorter!.status, "open");
          assert.include(shorter!.notes, "Its status was review.");
          assert.deepStrictEqual(
            [...inShop.facts],
            [
              ["tax", "Nineteen percent"],
              ["tax-from-spring-work", "Seven for books"],
            ],
          );
          assert.deepStrictEqual([...inPaper.facts], [["cents", "Round half up"]]);

          // The old notes are whole and only to read.
          assert.deepStrictEqual(yield* machine.notes(folder), before);
          assert.isFalse((yield* machine.attempt(folder, ["create", "Too late"])).isDone);

          // Stopped before it could note what arrived, and then what it noted but the project changed.
          yield* fs.remove(machine.at("t3", "userdata", "beads-moves.json"));
          yield* machine.run(shop.folder, ["close", fix!.id, "--force"]);
          yield* giveAll;
          yield* giveAll;
          const again = yield* machine.notes(shop.folder);
          assert.deepStrictEqual(titles(again), titles(inShop));
          assert.strictEqual(again.entries.get(fix!.id)?.status, "closed");
          assert.deepStrictEqual(again.facts, inShop.facts);
          assert.deepStrictEqual(
            (yield* mover.goneNotes(yield* books.get(bookId))).projects.map(
              ({ projectId }) => projectId,
            ),
            [ProjectId.make("blog")],
          );
        }).pipe(Effect.provide(machine.layer));
      }).pipe(Effect.scoped),
  );
});
