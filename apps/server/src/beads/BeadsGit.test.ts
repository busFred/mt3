// oxlint-disable effecttsgo/node-builtin-import -- the tests are skipped, before any runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type BeadsConflict, BeadsError, type BeadsOwner } from "@t3tools/contracts/beads";
import { beadsBookId, type BookRecord } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsConflicts from "./BeadsConflicts.ts";
import * as BeadsGit from "./BeadsGit.ts";
import { readList } from "./noteLists.ts";
import { type Notes, readNotes } from "./notesMerge.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
// The notes of whoever runs this are never opened: only the program is theirs.
const program =
  NodeChildProcess.spawnSync(isWindows ? "where" : "which", ["bd"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim() ?? "";

const owner: BeadsOwner = { kind: "group", id: "spring", name: "Spring work" };
const names = { owner, database: "garden-plan", prefix: "garden" };
const quiet = () => Effect.void;
/** Each makes lists of its own, which takes `bd` seconds. */
const together = { concurrent: true, timeout: 90_000 };

/** The real repository, and its host, which says what the test wants. */
const makeHost = Effect.fn(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads git " }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  const git = Effect.fn(function* (...args: ReadonlyArray<string>) {
    const output = yield* runner.run({ command: "git", args, cwd: home }).pipe(Effect.orDie);
    assert.strictEqual(Number(output.code), 0, `${args.join(" ")}: ${output.stderr}`);
    return output.stdout.trim();
  });
  const origin = at("origin.git");
  yield* git("init", "--quiet", "--bare", origin);
  const host = { isPrivate: true, asked: 0 };
  return {
    at,
    git,
    host,
    url: NodeURL.pathToFileURL(origin).href,
    refs: git("--git-dir", origin, "for-each-ref", "--format=%(refname) %(objectname)"),
    layer: Layer.succeed(PrivateRepositories.PrivateRepositories, {
      check: () =>
        Effect.suspend(() => {
          host.asked += 1;
          return host.isPrivate
            ? Effect.void
            : Effect.fail(new BeadsError({ failure: "not_private", message: "It is public." }));
        }),
      make: () => Effect.succeed(NodeURL.pathToFileURL(origin).href),
    }),
  };
});
type Host = Effect.Success<ReturnType<typeof makeHost>>;

/** A machine with a home of its own, and an agent on it. */
const makeMachine = Effect.fn(function* (host: Host, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const runner = yield* ProcessRunner.make();
  const home = host.at(name);
  yield* fs.makeDirectory(host.at(name, ".local", "bin"), { recursive: true });
  yield* fs.symlink(program, host.at(name, ".local", "bin", "bd"));
  const folder = host.at(name, "notes");
  const environment: NodeJS.ProcessEnv = {
    // The runner adds what this process has.
    ...Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined])),
    PATH: (yield* HostProcess.Environment).PATH,
    HOME: home,
  };
  const layer = BeadsConflicts.layer.pipe(
    Layer.provideMerge(BeadsGit.layer),
    Layer.provideMerge(BdCli.layer),
    Layer.provide(host.layer),
    Layer.provide(ProcessRunner.layer),
    Layer.provide(ServerConfig.ServerConfig.layerTest(home, host.at(name, "t3 home"))),
    Layer.provide(Layer.succeed(HostProcess.Environment, environment)),
  );
  const services = yield* Layer.build(layer);
  const git = Context.get(services, BeadsGit.BeadsGit);
  const conflicts = Context.get(services, BeadsConflicts.BeadsConflicts);
  const bd = Effect.fn(function* (...args: ReadonlyArray<string>) {
    const output = yield* runner
      .run({
        command: program,
        args: ["--actor", `Session on ${name}`, ...args],
        cwd: folder,
        env: { ...environment, BEADS_DIR: host.at(name, "notes", ".beads") },
      })
      .pipe(Effect.orDie);
    assert.strictEqual(Number(output.code), 0, `${args.join(" ")}: ${output.stderr}`);
    return output.stdout.trim();
  });
  const notes = Effect.gen(function* () {
    const file = host.at(name, "all.jsonl");
    yield* bd("export", "--all", "--output", file);
    return readNotes(yield* fs.readFileString(file));
  });
  const book: BookRecord = {
    ...names,
    id: beadsBookId(owner),
    place: { kind: "git", url: host.url },
    without: new Set(),
    send: "turn",
    gone: null,
  };
  return {
    folder,
    git,
    bd,
    notes,
    sync: git.sync(book, folder, quiet),
    state: git.stateOf(book, folder),
    setUp: git.setUp(
      {
        ...names,
        folder,
        place: { kind: "git", repository: { kind: "existing", url: host.url } },
      },
      quiet,
    ),
    connect: git.connect(book, folder, quiet),
    stop: git.stop(book, folder),
    takeOver: Effect.gen(function* () {
      const list = yield* readList(folder);
      return yield* git.takeOver({ owner, list: list! });
    }),
    conflicts: conflicts.list(book, folder),
    /** `seen` is what the page shows. */
    settle: (seen: ReadonlyArray<BeadsConflict>, id: string, use: "here" | "there") => {
      const { kind, mark } = seen.find((one) => one.id === id)!;
      return conflicts.settle(book, folder, { kind, id, use, mark });
    },
  };
});

/** Everything but when it was written. */
const plain = ({ entries, facts }: Notes) => ({
  facts: Object.fromEntries([...facts].sort()),
  entries: Object.fromEntries(
    [...entries]
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([id, entry]) => [
        id,
        Object.fromEntries([...entry].filter(([name]) => !name.endsWith("_at")).sort()),
      ]),
  ),
});
const textsOf = (notes: Notes) => JSON.stringify(plain(notes));

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsGit", (it) => {
  it.effect.skipIf(program === "")(
    "brings every note of two machines together",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const runner = yield* ProcessRunner.make();
        const inFolder = (cwd: string, ...args: ReadonlyArray<string>) =>
          runner.run({ command: "git", args, cwd }).pipe(Effect.orDie);
        const host = yield* makeHost();
        const one = yield* makeMachine(host, "one");
        const two = yield* makeMachine(host, "two");
        const { book } = yield* one.setUp;
        assert.deepStrictEqual(book, { ...names, place: { kind: "git", url: host.url } });
        assert.match(yield* host.refs, /refs\/dolt\/data .*\n.*refs\/heads\/main/s);

        yield* one.bd("create", "Water the beans", "--id", "garden-1", "--labels", "daily");
        yield* one.bd("remember", "--key", "soil", "Beans like it loose");
        yield* one.sync;
        // Where bd would begin to copy the list by itself.
        yield* fs.makeDirectory(two.folder);
        yield* inFolder(two.folder, "init", "--quiet");
        yield* inFolder(two.folder, "remote", "add", "origin", "https://example.invalid/it.git");
        yield* two.connect;
        assert.deepStrictEqual(plain(yield* two.notes), plain(yield* one.notes));
        const files = yield* fs.readDirectory(`${two.folder}/.beads`);
        assert.deepStrictEqual(
          files.filter((name) => name.startsWith("backup")),
          [],
        );

        // Other facts of one entry on each side, and things that only one side has.
        yield* one.bd("update", "garden-1", "--description", "In the morning");
        yield* one.bd("label", "add", "garden-1", "summer");
        yield* one.bd("create", "Build a fence", "--id", "garden-2");
        yield* one.bd("dep", "add", "garden-2", "garden-1");
        yield* two.bd("update", "garden-1", "--priority", "1");
        yield* two.bd("comment", "garden-1", "They were dry");
        yield* two.bd("label", "remove", "garden-1", "daily");
        yield* two.bd("remember", "--key", "fence", "Hares jump 60 cm");
        yield* two.bd("forget", "soil");
        yield* two.sync;
        const { conflicts } = yield* one.sync;
        assert.strictEqual(conflicts, 0);
        yield* two.sync;

        const { entries, facts } = yield* one.notes;
        assert.deepStrictEqual(Object.fromEntries(facts), { fence: "Hares jump 60 cm" });
        const beans = entries.get("garden-1")!;
        assert.strictEqual(beans.get("description"), "In the morning");
        assert.strictEqual(beans.get("priority"), 1);
        assert.isTrue(beans.has("label summer"));
        assert.isFalse(beans.has("label daily"));
        assert.match(textsOf(yield* one.notes), /They were dry/);
        assert.isTrue(entries.get("garden-2")!.has("link garden-1"));
        assert.deepStrictEqual(plain(yield* two.notes), plain(yield* one.notes));
        assert.notStrictEqual((yield* one.state).syncedAt, null);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(program === "")(
    "asks about what both changed, sends nothing before, and keeps what was not chosen",
    () =>
      Effect.gen(function* () {
        const host = yield* makeHost();
        const one = yield* makeMachine(host, "one");
        const two = yield* makeMachine(host, "two");
        yield* one.setUp;
        for (const [id, title] of [
          ["garden-1", "Motor test"],
          ["garden-2", "Deleted on two"],
          ["garden-3", "Deleted on one"],
          ["garden-4", "Needed on two"],
          ["garden-5", "Only two"],
        ]) {
          yield* one.bd("create", title!, "--id", id!, "--description", `About ${id}`);
        }
        yield* one.bd("remember", "--key", "grip", "At most 10 N");
        yield* one.sync;
        yield* two.connect;

        yield* one.bd("remember", "--key", "grip", "At most 12 N");
        yield* one.bd("update", "garden-1", "--title", "Motor test on one");
        yield* one.bd("comment", "garden-2", "Waits for the cable");
        yield* one.bd("delete", "--force", "garden-3");
        yield* one.bd("delete", "--force", "garden-4");
        yield* one.sync;
        yield* two.bd("remember", "--key", "grip", "At most 15 N");
        yield* two.bd("update", "garden-1", "--title", "Motor test on two");
        yield* two.bd("delete", "--force", "garden-2");
        yield* two.bd("update", "garden-3", "--description", "Needs oil");
        yield* two.bd("update", "garden-5", "--notes", "Nobody else has this");
        yield* two.bd("dep", "add", "garden-5", "garden-4");
        const sent = yield* host.refs;
        const before = plain(yield* two.notes);

        assert.strictEqual((yield* two.sync).conflicts, 5);
        assert.strictEqual(yield* host.refs, sent);
        assert.deepStrictEqual(plain(yield* two.notes), before);
        assert.strictEqual((yield* two.state).conflicts, 5);
        const found = yield* two.conflicts;
        const of = (id: string) => found.find((conflict) => conflict.id === id)!;
        assert.deepStrictEqual(
          [of("grip").here.text, of("grip").there.text],
          ["At most 15 N", "At most 12 N"],
        );
        assert.strictEqual(of("garden-1").here.text, "Title: Motor test on two");
        assert.strictEqual(of("garden-1").there.text, "Title: Motor test on one");
        assert.strictEqual(of("garden-1").here.by, "Session on two");
        assert.deepStrictEqual(
          [of("garden-2").here.text, of("garden-2").there.text],
          [null, "Comment: Waits for the cable"],
        );
        assert.deepStrictEqual(
          [of("garden-3").here.text, of("garden-3").there.text],
          ["Description: Needs oil", null],
        );
        assert.deepStrictEqual(
          [of("garden-4").here.text, of("garden-4").there.text],
          ["Linked from garden-5", null],
        );

        // Agents go on meanwhile, and one changes what was settled already.
        yield* two.settle(found, "grip", "here");
        yield* two.settle(found, "garden-1", "there");
        yield* two.settle(found, "garden-2", "there");
        yield* two.settle(found, "garden-3", "there");
        assert.strictEqual(yield* host.refs, sent);
        yield* two.bd("create", "Written meanwhile", "--id", "garden-6");
        yield* two.bd("remember", "--key", "grip", "At most 16 N");
        yield* two.settle(found, "garden-4", "here");
        const again = yield* two.conflicts;
        assert.deepStrictEqual(
          again.map(({ id, here }) => [id, here.text]),
          [["grip", "At most 16 N"]],
        );
        // A page that still shows the text from before.
        const late = yield* Effect.flip(two.settle(found, "grip", "here"));
        assert.match(late.message, /changed again meanwhile/);
        assert.deepStrictEqual(yield* two.conflicts, again);
        assert.strictEqual(yield* host.refs, sent);
        yield* two.settle(again, "grip", "here");
        assert.strictEqual((yield* two.state).problem, null);
        assert.strictEqual((yield* two.state).conflicts, 0);
        assert.notStrictEqual(yield* host.refs, sent);
        yield* one.sync;

        const notes = yield* one.notes;
        assert.deepStrictEqual(plain(yield* two.notes), plain(notes));
        assert.deepStrictEqual(Object.fromEntries(notes.facts), { grip: "At most 16 N" });
        assert.strictEqual(notes.entries.get("garden-1")!.get("title"), "Motor test on one");
        assert.strictEqual(notes.entries.get("garden-2")!.get("description"), "About garden-2");
        assert.isFalse(notes.entries.has("garden-3"));
        assert.isTrue(notes.entries.has("garden-4"));
        assert.isTrue(notes.entries.get("garden-5")!.has("link garden-4"));
        assert.isTrue(notes.entries.has("garden-6"));
        // One entry each for the fact's and the deleted entry's text.
        assert.strictEqual(notes.entries.size, 7);
        const texts = textsOf(notes);
        for (const text of [
          "Waits for the cable",
          "Nobody else has this",
          "At most 12 N",
          "Motor test on two",
          "Needs oil",
        ]) {
          assert.include(texts, text);
        }
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(program === "")(
    "sends nothing to a repository that is not private",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const host = yield* makeHost();
        const one = yield* makeMachine(host, "one");
        host.host.isPrivate = false;
        assert.strictEqual((yield* Effect.flip(one.setUp)).failure, "not_private");
        assert.strictEqual(yield* host.refs, "");
        assert.isFalse(yield* fs.exists(host.at("one", "notes", ".beads")));

        host.host.isPrivate = true;
        yield* one.setUp;
        const sent = yield* host.refs;
        yield* one.bd("create", "A secret", "--id", "garden-1");
        host.host.isPrivate = false;
        assert.strictEqual((yield* Effect.flip(one.sync)).failure, "not_private");
        assert.strictEqual((yield* one.state).problem, "It is public.");
        // What an agent's own habit would do.
        yield* one.bd("dolt", "push");
        assert.strictEqual(yield* host.refs, sent);

        host.host.isPrivate = true;
        const { asked } = host.host;
        yield* one.sync;
        assert.strictEqual(host.host.asked, asked + 1);
        assert.strictEqual((yield* one.state).problem, null);
        assert.notStrictEqual(yield* host.refs, sent);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(program === "")(
    "takes one book only, and lets go of it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const host = yield* makeHost();
        const one = yield* makeMachine(host, "one");
        const two = yield* makeMachine(host, "two");
        yield* one.setUp;
        yield* one.bd("create", "Stays", "--id", "garden-1");
        const sent = yield* host.refs;
        assert.strictEqual((yield* Effect.flip(two.setUp)).failure, "exists");
        assert.isFalse(yield* fs.exists(host.at("two", "notes", ".beads")));
        assert.strictEqual(yield* host.refs, sent);

        // As after another machine let go of the book while this one was off.
        assert.deepStrictEqual((yield* one.takeOver).book.place, { kind: "git", url: host.url });

        // As after a stop that was broken off before the list had the real address again.
        yield* one.bd("dolt", "remote", "remove", "origin");
        yield* one.stop;
        assert.strictEqual(yield* host.refs, sent);
        assert.strictEqual((yield* one.notes).entries.size, 1);
        assert.include(yield* one.bd("dolt", "remote", "list"), host.url);

        const { book } = yield* one.takeOver;
        assert.deepStrictEqual(book.place, { kind: "git", url: host.url });
        assert.strictEqual(yield* host.refs, sent);
        yield* one.sync;
        yield* two.connect;
        assert.deepStrictEqual(plain(yield* two.notes), plain(yield* one.notes));
      }).pipe(Effect.scoped),
    together,
  );
});
