// oxlint-disable effecttsgo/node-builtin-import -- the test is skipped, before it runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBook, BeadsOwner } from "@t3tools/contracts/beads";
import { EventId, ProjectId, ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beadsEntryKey, type EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { beadsBookId, changeBook, declineNotes, noteBook } from "@t3tools/shared/beadsBooks";
import { EVERYWHERE, setEverywhereEntry } from "@t3tools/shared/everywhereSettings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsTold from "./BeadsTold.ts";
import * as BeadsLayer from "./layer.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";
import { INIT_FLAGS } from "./parts.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
const bd =
  NodeChildProcess.spawnSync("which", ["bd"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  }).stdout?.trim() ?? "";

const NOW = "2027-01-01T00:00:00.000Z";
const garden = ProjectId.make("garden");
const session = ThreadId.make("5e551011-0000-4000-8000-000000000001");
const child = ThreadId.make("5e551011-0000-4000-8000-000000000002");
const readNote = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        created_by: Schema.String,
        assignee: Schema.optional(Schema.String),
        status: Schema.String,
      }),
    ),
  ),
);

const makeWorld = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-told-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  const runner = yield* ProcessRunner.make();
  yield* fs.makeDirectory(at("bin"));
  yield* fs.symlink(bd, at("bin", "bd"));
  const environment = {
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: `${at("bin")}:${(yield* HostProcess.Environment).PATH}`,
    HOME: home,
  };
  /** As the agent of a session runs it, whose shell names another list. */
  const shell = (thread: string, folder: string, command: string) =>
    runner
      .run({
        command: "sh",
        args: ["-c", command],
        cwd: folder,
        env: { ...environment, BEADS_ACTOR: thread, BEADS_DIR: at("garden", ".beads") },
      })
      .pipe(Effect.orDie);
  const run = Effect.fn(function* (folder: string, command: string) {
    const { code, stdout, stderr } = yield* shell("user", folder, command);
    assert.strictEqual(Number(code), 0, `${command}: ${stderr}`);
    return stdout;
  });
  const makeList = Effect.fn(function* (folder: string, prefix: string) {
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* run(
      folder,
      `BEADS_DIR="$PWD/.beads" bd init ${INIT_FLAGS.join(" ")} --prefix ${prefix}`,
    );
  });
  yield* fs.makeDirectory(at("garden"));
  yield* run(
    at("garden"),
    "git init -q && git -c user.name=T -c user.email=t@example.com commit -q --allow-empty -m start && git worktree add -q ../branch",
  );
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
  return { at, shell, run, makeList, layer };
});

/** A project with a session in the group "Spring work" and what that one started. */
const addSessions = Effect.fn(function* (folder: string) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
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
  const now = DateTime.makeUnsafe(NOW);
  yield* store.apply(
    threadCreatedEvent(
      "session",
      makeThread(session, now, {
        projectId: garden,
        group: { id: "spring", name: "Spring work" },
      }),
    ),
  );
  yield* store.apply(
    threadCreatedEvent(
      "child",
      makeThread(child, now, {
        projectId: garden,
        lineage: {
          parentThreadId: session,
          relationshipToParent: "subagent",
          rootThreadId: session,
        },
      }),
    ),
  );
  const books = yield* BeadsBooks.BeadsBooks;
  const settings = yield* ServerSettings.ServerSettingsService;
  const [project] = yield* books.projects;
  const machine = yield* books.machineId;
  let clock = Date.parse(NOW);
  return {
    books,
    owner: {
      kind: "project",
      key: project!.key,
      name: "Garden plan",
      copies: [{ machine, projectId: garden }],
    } satisfies BeadsOwner,
    place: { kind: "machine", machine } satisfies BeadsBook["place"],
    /** What the app does. */
    change: Effect.fn(function* (
      edit: (entries: EverywhereSettings, now: number) => EverywhereSettings,
    ) {
      const { everywhere } = yield* settings.getSettings;
      yield* settings.updateSettings({ everywhere: edit(everywhere, (clock += 2)) });
    }),
  };
});

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsTold", (it) => {
  it.effect.skipIf(bd === "" || isWindows)(
    "names a call that lands in the session's own notes from anywhere, and tells each change once",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld;
        const notesFolder = world.at("other place", "spring");
        yield* world.makeList(notesFolder, "spring");
        yield* Effect.gen(function* () {
          const told = yield* BeadsTold.BeadsTold;
          const { books, owner, place, change } = yield* addSessions(world.at("garden"));
          const start = { threadId: session, providerThreadId: ProviderThreadId.make("p1") };
          const next = { ...start, driver: "claudeAgent", hasStarted: true };
          const tell = Effect.fn(function* (
            service: BeadsTold.BeadsTold["Service"],
            input: typeof next,
          ) {
            const { note, delivered } = yield* service.change(input);
            yield* delivered;
            return note;
          });

          // bd is here, so a project without notes says so; with an answer of the user it does not.
          assert.deepStrictEqual(yield* told.ofThread(session), { kind: "none" });
          assert.include(yield* told.text(null), "Never run `bd init`");
          assert.strictEqual(yield* tell(told, next), "");

          // The user wants none: said to a running session, and when it is taken back.
          const isDeclined = (value: boolean) =>
            change((entries, now) =>
              setEverywhereEntry(
                declineNotes(entries, owner, now),
                beadsEntryKey({ bookId: beadsBookId(owner), fact: "declined" }),
                EVERYWHERE,
                value || undefined,
                { now: now + 1 },
              ),
            );
          yield* isDeclined(true);
          const never = yield* ServerSettings.ServerSettingsService;
          yield* never.updateSettings({ beadsNewProjects: "never" });
          assert.include(yield* tell(told, next), "keep no notes on this project");
          assert.strictEqual(yield* tell(told, next), "");
          assert.deepInclude(yield* told.state(session), { state: "declined" });
          yield* isDeclined(false);
          assert.include(yield* tell(told, next), "no longer holds");
          assert.strictEqual(yield* tell(told, next), "");
          assert.isNull(yield* told.ofThread(session));
          yield* never.updateSettings({ beadsNewProjects: "ask" });

          // Its project has a list of its own, where nothing of this may land.
          yield* world.makeList(world.at("garden"), "garden");
          const group: BeadsOwner = { kind: "group", id: "spring", name: "Spring work" };
          const names = { database: "spring", prefix: "spring", place };
          yield* books.keepFolder(beadsBookId(group), notesFolder);
          yield* change((entries, now) => noteBook(entries, { owner: group, ...names }, now));

          yield* fs.writeFileString(
            `${notesFolder}/.beads/.env`,
            "BEADS_DOLT_PASSWORD=sentinel-key\n",
          );
          const note = yield* tell(told, next);
          const read = [note, yield* told.text((yield* books.all)[0]!), yield* told.state(session)];
          assert.notInclude(JSON.stringify(read), "sentinel-key");
          assert.include(note, "your notes changed");
          assert.include(note, 'session group, "Spring work"');
          assert.strictEqual(yield* tell(told, next), "");
          const [, call] = /only as `(.+?) <command>`/.exec(note) ?? [];
          assert.isDefined(call);
          for (const [folder, thread] of [
            [world.at("garden"), session],
            [world.at("branch"), child],
            [world.at(), session],
          ] as const) {
            const title = `From ${folder}`;
            yield* world.shell(thread, folder, `${call} create "${title}" -d "text"`);
            const ready = yield* world.shell(thread, folder, `${call} ready`);
            assert.include(ready.stdout, title);
          }
          const { stdout } = yield* world.shell(session, world.at("branch"), `${call} list --json`);
          const [id] = /spring-\w+/.exec(stdout) ?? [];
          assert.deepStrictEqual(
            readNote(stdout)
              .map(({ created_by }) => created_by)
              .sort(),
            [session, session, child].sort(),
          );
          const claim = `${call} update ${id} --claim`;
          assert.strictEqual(Number((yield* world.shell(session, world.at(), claim)).code), 0);
          assert.notStrictEqual(Number((yield* world.shell(child, world.at(), claim)).code), 0);
          const shown = readNote(yield* world.run(world.at(), `${call} show ${id} --json`))[0];
          assert.strictEqual(shown?.assignee, session);
          // Given back with what is left, for the next session.
          const giveBack = `${call} update ${id} --append-notes "The second bed" && ${call} unclaim ${id}`;
          assert.strictEqual(Number((yield* world.shell(session, world.at(), giveBack)).code), 0);
          assert.strictEqual(Number((yield* world.shell(child, world.at(), claim)).code), 0);
          assert.include(yield* world.run(world.at(), `${call} show ${id}`), "The second bed");
          yield* world.run(world.at("branch"), `${call} remember "Beans like it loose"`);
          assert.include(yield* world.run(world.at(), `${call} memories beans`), "loose");
          // Its holder closes it, and no one else can.
          const close = `${call} close ${id}`;
          assert.notStrictEqual(Number((yield* world.shell(session, world.at(), close)).code), 0);
          assert.strictEqual(Number((yield* world.shell(child, world.at(), close)).code), 0);
          assert.include(
            yield* world.run(world.at("garden"), 'bd -C "$PWD" list'),
            "No issues found",
          );
          assert.deepInclude(yield* told.state(child), {
            state: "ready",
            counts: { entries: 3, facts: 1 },
          });

          // Another mt3 after a restart knows what the session was told.
          const again = Context.get(
            yield* Layer.build(Layer.fresh(BeadsTold.layer)),
            BeadsTold.BeadsTold,
          );
          assert.strictEqual(yield* tell(again, next), "");
          yield* change((entries, now) =>
            changeBook(entries, beadsBookId(group), { fact: "gone", value: "ask" }, now),
          );
          assert.include(yield* tell(again, next), "no longer yours");
          assert.strictEqual(yield* tell(again, next), "");

          // One whose folder went away would put its notes into the list above it.
          const lost = world.at("garden", "lost");
          yield* fs.makeDirectory(lost);
          yield* books.keepFolder(beadsBookId(group), lost);
          yield* change((entries, now) => noteBook(entries, { owner: group, ...names }, now));
          const missing = yield* tell(told, next);
          assert.include(missing, "cannot reach them");
          assert.notInclude(missing, "-C");

          // Once mt3 knows the project's own list, the session may read there, and write the user's
          // decisions about the whole project.
          yield* books.keepFolder(beadsBookId(group), notesFolder);
          yield* books.keepFolder(beadsBookId(owner), world.at("garden"));
          yield* change((entries, now) =>
            noteBook(entries, { owner, database: "garden", prefix: "garden", place }, now),
          );
          const changed = yield* tell(told, next);
          const [, projectCall] = /read them as `(.+?) <command>`/.exec(changed) ?? [];
          const [, decide] = /whole project: `(.+?) "<decision>"`/.exec(changed) ?? [];
          assert.isDefined(projectCall);
          assert.isDefined(decide);
          const own = yield* world.shell(session, world.at(), `${projectCall} create "Not here"`);
          assert.notStrictEqual(Number(own.code), 0);
          assert.include(yield* world.run(world.at(), `${projectCall} list`), "No issues found");
          const wrote = yield* world.shell(session, world.at(), `${decide} "No peat anywhere"`);
          assert.strictEqual(Number(wrote.code), 0);
          assert.include(yield* world.run(world.at(), `${projectCall} memories peat`), "No peat");
          assert.notInclude(yield* world.run(world.at(), `${call} memories peat`), "No peat");
        }).pipe(Effect.provide(world.layer));
      }).pipe(Effect.scoped),
  );
});

it("quotes a folder for the shells of Linux and Windows", () => {
  assert.strictEqual(BeadsTold.shellWord("/work/shop", "linux"), "/work/shop");
  assert.strictEqual(BeadsTold.shellWord('/work/a "$b', "linux"), '"/work/a \\"\\$b"');
  assert.strictEqual(
    BeadsTold.shellWord("C:\\Users\\First Last\\notes", "win32"),
    '"C:/Users/First Last/notes"',
  );
});
