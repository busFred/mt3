import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBook, BeadsNewPlace } from "@t3tools/contracts/beads";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import {
  beadsBookId,
  bookSign,
  changeBook,
  noteBook,
  noteServer,
} from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import {
  bd,
  canServe,
  commitsOf,
  freePort,
  type Machine,
  makeMachine,
  makeWorld,
  names,
  NOW,
  quiet,
  settled,
  titles,
} from "./beadsMachines.testkit.ts";
import * as BeadsKeeper from "./BeadsKeeper.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsServers from "./BeadsServers.ts";
import { readKey } from "./bookKeys.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";

const owner = { kind: "group", id: "spring", name: "Spring work" } as const;
const bookId = beadsBookId(owner);

/** A machine whose mt3 runs until the scope ends. */
const start = Effect.fn(function* (machine: Machine) {
  const services = yield* Layer.build(machine.layer);
  const fs = yield* FileSystem.FileSystem;
  const books = Context.get(services, BeadsBooks.BeadsBooks);
  return {
    machine,
    services,
    books,
    /** Where an agent has to write now. */
    folder: Effect.gen(function* () {
      const { folder } = yield* books.here(yield* books.get(bookId));
      yield* fs.makeDirectory(folder!, { recursive: true });
      return folder!;
    }),
    beads: Context.get(services, Beads.Beads),
    git: Context.get(services, BeadsGit.BeadsGit),
    mover: Context.get(services, BeadsMove.BeadsMove),
    servers: Context.get(services, BeadsServers.BeadsServers),
    settings: Context.get(services, ServerSettings.ServerSettingsService),
  };
});
type Running = Effect.Success<ReturnType<typeof start>>;

/** What the app does: writes an entry, which travels to every machine. */
const makeApp = (machines: ReadonlyArray<Running>) => {
  let everywhere: EverywhereSettings = {};
  let now = Date.parse(NOW);
  const write = (change: (entries: EverywhereSettings, now: number) => EverywhereSettings) =>
    Effect.suspend(() => {
      everywhere = change(everywhere, ++now);
      return Effect.forEach(machines, ({ settings }) => settings.updateSettings({ everywhere }));
    });
  return {
    write,
    entries: () => everywhere,
    note: (book: BeadsBook) => write((entries, at) => noteBook(entries, book, at)),
    runServer: Effect.fn(function* ({ servers }: Running) {
      const input = { name: "Home", reach: "machine", copies: "none" } as const;
      const made = yield* servers.run({ ...input, port: yield* freePort }, quiet);
      yield* write((entries, at) => noteServer(entries, made.id, made.server, at));
      return made.id;
    }),
  };
};

/** An agent that writes all the time. Answers what was taken, and why the rest was not. */
const keepWriting = Effect.fn(function* ({ machine, folder }: Running, name: string) {
  const written: Array<string> = [];
  const refused: Array<string> = [];
  const isOver = yield* Ref.make(false);
  const agent = yield* Effect.gen(function* () {
    for (let index = 0; !(yield* Ref.get(isOver)); index += 1) {
      const title = `${name} ${index}`;
      const at = yield* folder;
      const { isDone, stderr } = yield* machine.attempt(at, ["create", title], name, {
        BEADS_DIR: `${at}/.beads`,
      });
      if (isDone) written.push(title);
      else {
        refused.push(stderr);
      }
    }
  }).pipe(Effect.forkChild);
  return Effect.gen(function* () {
    yield* Ref.set(isOver, true);
    yield* Fiber.join(agent);
    return { written, refused };
  });
});

const git = (name: string) => ({ kind: "git", repository: { kind: "new", name } }) as const;
const machine = { kind: "machine" } as const;
/** Who moves the notes, and where to. */
type Way = readonly [who: "keeper" | "laptop", to: BeadsNewPlace | "server", database: string];

/** A server on the one machine, notes that begin on the other, and an agent on each that writes on. */
const goThrough = Effect.fn(function* (ways: ReadonlyArray<Way>) {
  const fs = yield* FileSystem.FileSystem;
  const world = yield* makeWorld();
  const keeper = yield* start(yield* makeMachine(world));
  const laptop = yield* start(yield* makeMachine(world));
  const app = makeApp([keeper, laptop]);
  const serverId = yield* app.runServer(keeper);
  const set = yield* laptop.beads.setUp({ owner, ...names, place: machine }, quiet);
  yield* app.note(set.book);
  const { run, create } = laptop.machine;
  const folder = yield* laptop.folder;
  const first = yield* create(folder, ["First", "--labels", "soil"]);
  yield* run(folder, ["comment", first, "Only in the evening"]);
  yield* run(folder, ["remember", "--key", "soil", "Loose"]);
  yield* run(folder, ["create", "Look again", "--ephemeral"]);
  const before = (yield* laptop.machine.notes(folder)).entries.get(first);
  const history = yield* commitsOf(laptop.machine, folder, first);

  const stopLaptop = yield* keepWriting(laptop, "Laptop");
  const stopKeeper = yield* keepWriting(keeper, "Keeper");
  for (const [name, to, database] of ways) {
    const who = name === "keeper" ? keeper : laptop;
    const place = to === "server" ? ({ kind: "server", serverId } as const) : to;
    if ((yield* who.books.get(bookId)).place.kind === "git") {
      for (const one of [keeper, laptop]) {
        yield* one.beads.withBook(bookId, (book, at) => one.git.sync(book, at, quiet));
      }
    }
    const { book } = yield* who.beads.withBook(bookId, (now) =>
      who.mover.move(now, { place, database, old: "keep" }, quiet),
    );
    yield* app.note(book);
    const at = yield* who.folder;
    yield* settled(
      Effect.map(fs.exists(`${at}/.beads/MIGRATION-FREEZE`), (isHeld) => !isHeld),
    ).pipe(Effect.provide(who.services));
    const other = who === keeper ? laptop : keeper;
    if (book.place.kind !== "machine") yield* other.beads.connect(bookId, quiet);
  }
  const mine = yield* stopLaptop;
  const theirs = yield* stopKeeper;
  // Nothing was dropped without a word.
  for (const said of [...mine.refused, ...theirs.refused]) assert.notStrictEqual(said.trim(), "");

  const last = yield* laptop.machine.notes(folder);
  const seen = new Set(titles(last));
  assert.deepStrictEqual(
    mine.written.filter((title) => !seen.has(title)),
    [],
  );
  // What the keeper had not sent when the notes went to the laptop alone is still on it, in sight.
  yield* settled(
    Effect.gen(function* () {
      return (yield* keeper.books.here(yield* keeper.books.get(bookId))).list === null;
    }),
  ).pipe(Effect.provide(keeper.services));
  for (const old of yield* keeper.mover.old) {
    for (const title of titles(yield* keeper.machine.notes(old.folder))) seen.add(title);
  }
  assert.deepStrictEqual(
    theirs.written.filter((title) => !seen.has(title)),
    [],
  );
  assert.isNotEmpty(theirs.written);
  // bd sends a short-lived one nowhere, so it can be with the machine that had it last.
  assert.isTrue(seen.has("Look again"));
  assert.strictEqual(last.facts.get("soil"), "Loose");
  assert.deepStrictEqual(last.entries.get(first), before);
  const commits = yield* commitsOf(laptop.machine, folder, first);
  assert.deepStrictEqual(commits.slice(-history.length), history);
}, Effect.scoped);

/** Each runs programs for half a minute. */
const together = { concurrent: true, timeout: 120_000 };

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsPlaces", (it) => {
  it.effect.skipIf(!canServe)(
    "goes to a server, a repository and back, and loses nothing that two agents write",
    () =>
      goThrough([
        ["laptop", "server", "first"],
        ["keeper", git("one"), "garden"],
        ["laptop", machine, "garden"],
      ]),
    together,
  );
  it.effect.skipIf(!canServe)(
    "goes to a repository, a server and back, and loses nothing that two agents write",
    () =>
      goThrough([
        ["laptop", git("one"), "garden"],
        ["laptop", "server", "first"],
        ["laptop", machine, "garden"],
      ]),
    together,
  );

  it.effect.skipIf(bd === "")(
    "says at once that the notes of a new repository are missing, not that the old ones are ready",
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld();
        const desk = yield* start(yield* makeMachine(world));
        const laptop = yield* start(yield* makeMachine(world));
        const app = makeApp([desk, laptop]);
        const set = yield* desk.beads.setUp({ owner, ...names, place: git("one") }, quiet);
        yield* app.note(set.book);
        yield* laptop.beads.connect(bookId, quiet);
        const { book } = yield* desk.beads.withBook(bookId, (now) =>
          desk.mover.move(now, { place: git("two"), database: "garden", old: "keep" }, quiet),
        );
        yield* app.note(book);
        const sign = bookSign(yield* laptop.books.get(bookId), yield* laptop.books.machineId);
        const answer = yield* laptop.beads.overview.pipe(
          Stream.flatMap(({ books }) => Stream.fromIterable(books)),
          Stream.filter((here) => here.sign === sign),
          Stream.runHead,
        );
        assert.strictEqual(Option.getOrUndefined(answer)?.state, "missing");
        yield* laptop.beads.connect(bookId, quiet);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "keeps the user's own files, and a folder that waits lets nothing into the notes above it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld();
        const keeper = yield* start(yield* makeMachine(world));
        const laptop = yield* start(yield* makeMachine(world));
        const all = [keeper, laptop];
        const app = makeApp(all);
        const serverId = yield* app.runServer(keeper);
        const place = { kind: "server", serverId } as const;
        yield* app.note((yield* keeper.beads.setUp({ owner, ...names, place }, quiet)).book);
        yield* laptop.beads.connect(bookId, quiet);
        for (const { machine: at, folder } of all) {
          yield* at.init(at.home, "home");
          const beads = `${yield* folder}/.beads`;
          yield* fs.makeDirectory(`${beads}/formulas`);
          yield* fs.writeFileString(`${beads}/formulas/ship.toml`, "Of the user");
        }
        const file = (folder: string) =>
          fs
            .readFileString(`${folder}/.beads/formulas/ship.toml`)
            .pipe(Effect.orElseSucceed(() => "gone"));
        const { book } = yield* laptop.beads.withBook(bookId, (now) =>
          laptop.mover.move(now, { place: git("one"), database: "garden", old: "keep" }, quiet),
        );
        yield* app.note(book);
        const [folder, kept] = [yield* laptop.folder, yield* keeper.folder];
        // Nothing of the connection is left, which had a key, and the file never moved.
        yield* settled(Effect.map(fs.exists(`${folder}/.beads-old`), (isThere) => !isThere)).pipe(
          Effect.provide(laptop.services),
        );
        assert.strictEqual(yield* file(folder), "Of the user");
        assert.deepStrictEqual(yield* laptop.mover.old, []);

        // The other machine, which only follows.
        yield* settled(Effect.map(fs.exists(`${kept}/.beads/.env`), (isThere) => !isThere)).pipe(
          Effect.provide(keeper.services),
        );
        assert.isFalse((yield* keeper.machine.attempt(kept, ["create", "Too early"])).isDone);
        assert.deepStrictEqual(titles(yield* keeper.machine.notes(keeper.machine.home)), []);
        // Nothing of the connection is left, which had a key.
        yield* settled(Effect.map(fs.exists(`${kept}/.beads-old`), (isThere) => !isThere)).pipe(
          Effect.provide(keeper.services),
        );
        yield* keeper.beads.connect(bookId, quiet);
        assert.strictEqual(yield* file(kept), "Of the user");
        assert.deepStrictEqual(yield* keeper.mover.old, []);
        yield* keeper.machine.run(kept, ["create", "Goes on"]);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "goes from one server to another with a database of the same name, on every machine",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld();
        const one = yield* start(yield* makeMachine(world));
        const two = yield* start(yield* makeMachine(world));
        // Runs no server, so it has each key from another one.
        const three = yield* start(yield* makeMachine(world));
        const app = makeApp([one, two, three]);
        const [first, second] = [yield* app.runServer(one), yield* app.runServer(two)];
        const at = (serverId: string) => ({ kind: "server", serverId }) as const;
        yield* app.note(
          (yield* one.beads.setUp({ owner, ...names, place: at(first) }, quiet)).book,
        );
        yield* two.beads.connect(bookId, quiet);
        yield* three.beads.connect(bookId, quiet);
        const [here, there] = [yield* three.folder, yield* two.folder];
        yield* three.machine.run(here, ["create", "From before"]);
        const keyOf = (folder: string) =>
          Effect.map(readKey(folder), (key) => Redacted.value(key!));
        const oldKey = yield* keyOf(here);

        const ids = yield* Effect.forEach([one, two, three], ({ books }) => books.machineId);
        let asked = 0;
        for (const id of ids) {
          const receive = world.links.get(id)!;
          world.links.set(id, (from, request) => {
            if (request.kind === "want") asked += 1;
            return receive(from, request);
          });
        }
        const { book } = yield* two.beads.withBook(bookId, (now) =>
          two.mover.move(now, { place: at(second), database: "garden", old: "keep" }, quiet),
        );
        // The other machine has not heard of it, and would take the key for the one it has.
        const early = yield* Effect.result(
          two.servers.giveKey({ ...(yield* two.books.get(bookId)), ...book }, ids[2]!),
        );
        assert.strictEqual(early._tag, "Failure");
        assert.strictEqual(yield* keyOf(here), oldKey);
        // Somebody deleted this one's by hand.
        yield* fs.remove(`${yield* one.folder}/.beads`, { recursive: true });
        yield* app.note(book);
        yield* two.servers.giveKey(yield* two.books.get(bookId), ids[2]!);
        const state = yield* Effect.map(Stream.runHead(three.beads.overview), Option.getOrThrow);
        assert.notStrictEqual(state.books[0]?.state, "trouble");
        for (const { beads } of [three, one]) {
          yield* beads.connect(bookId, quiet).pipe(
            // It may have followed by itself already.
            Effect.catchIf(
              ({ failure }) => failure === "exists",
              () => Effect.void,
            ),
          );
        }
        for (const { books } of [one, three]) for (let i = 0; i < 20; i += 1) yield* books.changed;
        const isFree = (machine: Running, folder: string) =>
          machine.machine
            .attempt(folder, ["create", "Afterwards"])
            .pipe(Effect.map(({ isDone }) => isDone));
        yield* settled(isFree(two, there)).pipe(Effect.provide(two.services));
        assert.isTrue(yield* isFree(three, here));
        assert.isTrue(yield* isFree(one, yield* one.folder));
        const last = yield* two.machine.notes(there);
        assert.deepStrictEqual(titles(last), [...Array(3).fill("Afterwards"), "From before"]);
        for (const { machine, folder } of [one, three]) {
          assert.deepStrictEqual(yield* machine.notes(yield* folder), last);
        }
        assert.notStrictEqual(yield* keyOf(here), oldKey);
        assert.strictEqual(yield* keyOf(here), yield* keyOf(there));
        assert.isAtMost(asked, 4);

        // An agent that still knows the folder writes nowhere, and not into the notes above it either.
        yield* three.machine.init(three.machine.home, "home");
        yield* three.beads.stop(bookId);
        assert.isNull(yield* readKey(here));
        assert.isFalse((yield* three.machine.attempt(here, ["create", "Too late"])).isDone);
        assert.deepStrictEqual(titles(yield* three.machine.notes(three.machine.home)), []);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "leaves a database that somebody else makes in the same moment",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const keeperMachine = yield* makeMachine();
        const keeper = yield* start(keeperMachine);
        const app = makeApp([keeper]);
        const serverId = yield* app.runServer(keeper);
        const place = { kind: "server", serverId } as const;
        const dolt = Context.get(keeper.services, Dolt.Dolt);
        const keeping = Context.get(keeper.services, BeadsKeeper.BeadsKeeper);
        const admin = yield* Context.get(keeper.services, DoltServer.DoltServer).admin;
        // Runs the real program, and something else before the statement that is waited for.
        const program = keeperMachine.at("t3", "tools", "dolt", Dolt.DOLT_VERSION, "dolt");
        const real = yield* fs.realPath(program);
        const whenever = Effect.fn(function* (statement: string, before: string) {
          yield* fs.remove(program);
          yield* fs.writeFileString(
            program,
            `#!/bin/sh
said=$(cat)
case "$said" in *"${statement}"*) ${before} ;; esac
printf '%s\n' "$said" | "${real}" "$@"
`,
            { mode: 0o755 },
          );
        });
        const somebody = (name: string) =>
          `printf '%s\n' "CREATE DATABASE ${name}; CREATE TABLE ${name}.t (i INT PRIMARY KEY); INSERT INTO ${name}.t VALUES (7);" | "${real}" "$@" >/dev/null`;
        const setUp = (database: string) =>
          keeper.servers.setUp({ owner, database, prefix: "garden", place, folder: null }, quiet);
        const isThere = (name: string) =>
          Effect.map(dolt.ask(admin, [`SELECT i FROM ${name}.t`]), ([rows]) =>
            assert.deepStrictEqual(rows, [{ i: "7" }]),
          );

        yield* whenever("CREATE DATABASE \\`plum\\`", somebody("plum"));
        const made = yield* Effect.flip(setUp("plum"));
        yield* isThere("plum");
        assert.match(made.message, /mt3 leaves it as it is/);

        // A copy that comes with a move.
        const { book } = yield* keeper.beads.setUp({ owner, ...names, place: machine }, quiet);
        yield* app.note(book);
        yield* keeperMachine.run(yield* keeper.folder, ["create", "Water the beans"]);
        yield* whenever("'restore'", somebody("pear"));
        yield* Effect.flip(
          keeper.beads.withBook(bookId, (now) =>
            keeper.mover.move(now, { place, database: "pear", old: "delete" }, quiet),
          ),
        );
        yield* isThere("pear");
        // Ends in the middle: nobody knows whose the database is.
        const heldPath = keeperMachine.at("t3", "userdata", "beads-server", "moves.json");
        const one = { bookId, serverId, database: "pear", move: "m", isUnwanted: true };
        yield* fs.writeFileString(
          heldPath,
          JSON.stringify({ held: {}, made: { [`${serverId}/pear`]: one } }),
        );
        yield* keeping.takeBack({ bookId, serverId, database: "pear", move: "m" });
        yield* isThere("pear");

        // What another one deleted can still be brought back, and a key stays as long as its notes.
        yield* dolt.ask(admin, ["CREATE DATABASE keepsake", "DROP DATABASE keepsake"]);
        const fig = { bookId, serverId, database: "fig" };
        yield* keeping.make(fig, "garden");
        yield* whenever("DROP DATABASE", "exit 1");
        yield* Effect.flip(keeping.discard(fig));
        const key = keeperMachine.at("t3", "userdata", "beads-server", "books", serverId, "fig");
        assert.isNotNull(yield* readKey(key));
        yield* whenever("nothing", ":");
        yield* keeping.discard(fig);
        assert.isNull(yield* readKey(key));
        yield* dolt.ask(admin, ["CALL DOLT_UNDROP('keepsake')"]);

        // Rules of whoever runs the server are theirs.
        const rules = Effect.map(
          dolt.ask(admin, ["SELECT user, permissions FROM plum.dolt_branch_control"]),
          ([rows]) => JSON.stringify(rows),
        );
        yield* dolt.ask(admin, [
          "INSERT INTO plum.dolt_branch_control VALUES ('plum', '%', 'visitor', '%', 'read')",
        ]);
        assert.include(yield* rules, "visitor");
        // Of a book without an entry, so it is let go and not only to read for good.
        const held = { bookId: "other", serverId, database: "plum", move: "held" };
        yield* keeping.hold(held);
        yield* keeping.letGo(held, false);
        assert.include(yield* rules, "visitor");
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "gives one of two books a name on a server, and deletes nothing of somebody else there",
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld();
        const keeper = yield* start(yield* makeMachine(world));
        // For this one the server answers only on the other machine.
        const laptop = yield* start(yield* makeMachine(world, () => true));
        const app = makeApp([keeper, laptop]);
        const serverId = yield* app.runServer(keeper);
        const place = { kind: "server", serverId } as const;
        const own = Context.get(keeper.services, DoltServer.DoltServer);
        const dolt = Context.get(keeper.services, Dolt.Dolt);
        const admin = yield* own.admin;
        const setUp = (id: string, database: string) =>
          keeper.servers.setUp(
            {
              owner: { kind: "group", id, name: id },
              database,
              prefix: "garden",
              place,
              folder: null,
            },
            quiet,
          );
        const both = yield* Effect.forEach(
          ["spring", "summer"],
          (id) => Effect.result(setUp(id, "garden")),
          { concurrency: 2 },
        );
        assert.deepStrictEqual(both.map(({ _tag }) => _tag).sort(), ["Failure", "Success"]);
        const won = both.find((one) => one._tag === "Success")!.success.book;
        const key = yield* Context.get(keeper.services, BeadsKeys.BeadsKeys).loginOf({
          ...won,
          id: beadsBookId(won.owner),
          without: new Set(),
          send: "hand",
          gone: null,
        });
        const { host, port } = admin;
        yield* dolt.ask({ host, port, ...key! }, ["SELECT * FROM `garden`.issues"]);

        // Dolt takes these two names for one.
        yield* dolt.ask(admin, ["CREATE DATABASE `Orchard`"]);
        assert.strictEqual((yield* Effect.flip(setUp("autumn", "orchard"))).failure, "exists");
        const [databases, logins] = yield* dolt.ask(admin, [
          "SHOW DATABASES",
          "SELECT user FROM mysql.user WHERE user = 'orchard'",
        ]);
        assert.include(JSON.stringify(databases), "Orchard");
        assert.deepStrictEqual(logins, []);

        // Refused before anything is held or copied.
        const { book } = yield* laptop.beads.setUp({ owner, ...names, place: machine }, quiet);
        yield* app.note(book);
        const steps: Array<string> = [];
        const far = yield* Effect.flip(
          laptop.beads.withBook(bookId, (now) =>
            laptop.mover.move(now, { place, database: "far", old: "keep" }, (step) =>
              Effect.sync(() => steps.push(step)),
            ),
          ),
        );
        assert.match(far.message, /answers only on its own machine/);
        assert.deepStrictEqual(steps, ["checking"]);

        // The notes of a group that is gone.
        yield* app.note(won);
        const wonId = beadsBookId(won.owner);
        yield* keeper.beads.connect(wonId, quiet);
        yield* app.write((entries, at) =>
          changeBook(entries, wonId, { fact: "gone", value: "ask" }, at),
        );
        yield* keeper.beads.withBook(wonId, (now, folder) =>
          Effect.gen(function* () {
            yield* keeper.mover.give(now, quiet);
            assert.isFalse((yield* keeper.machine.attempt(folder, ["create", "Too late"])).isDone);
          }),
        );
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "lets everybody write again after the machine that moves, or the keeper, was stopped",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const world = yield* makeWorld();
        const keeperMachine = yield* makeMachine(world);
        const laptopMachine = yield* makeMachine(world);
        const keeperScope = yield* Scope.make();
        const keeper = yield* start(keeperMachine).pipe(Scope.provide(keeperScope));
        const laptopScope = yield* Scope.make();
        const laptop = yield* start(laptopMachine).pipe(Scope.provide(laptopScope));
        const app = makeApp([keeper, laptop]);
        const serverId = yield* app.runServer(keeper);
        const place = { kind: "server", serverId } as const;
        const { book } = yield* keeper.beads.setUp({ owner, ...names, place }, quiet);
        yield* app.note(book);
        yield* laptop.beads.connect(bookId, quiet);
        const agents = [
          { run: keeperMachine, folder: yield* keeper.folder },
          { run: laptopMachine, folder: yield* laptop.folder },
        ];
        const write = Effect.forEach(agents, ({ run, folder }) =>
          Effect.map(run.attempt(folder, ["create", "Water the beans"]), ({ isDone }) => isDone),
        );
        const writeAgain = write.pipe(Effect.repeat({ until: (all) => all.every((is) => is) }));
        assert.deepStrictEqual(yield* write, [true, true]);

        // The one that moves ends in the middle of the copying.
        yield* laptop.servers.hold(book, "first");
        assert.deepStrictEqual(yield* write, [false, false]);
        assert.match(yield* keeperMachine.run(agents[0]!.folder, ["list"]), /Water the beans/);
        yield* Scope.close(laptopScope, Exit.void);
        const beside = { folder: agents[1]!.folder, old: "", fresh: "", from: book, made: book };
        const stopped = { stage: "copying", ...beside, keepsOld: true, move: "first" };
        const state = { old: [], seen: {}, unsent: {}, given: {}, owed: [] };
        yield* fs.writeFileString(
          laptopMachine.at("t3", "userdata", "beads-moves.json"),
          JSON.stringify({ ...state, moves: { [bookId]: stopped } }),
        );
        const back = yield* start(laptopMachine);
        yield* back.settings.updateSettings({ everywhere: app.entries() });
        yield* writeAgain;

        // The keeper ends. Nobody gets in between as long as the other one goes on moving.
        yield* back.servers.hold(book, "second");
        yield* Scope.close(keeperScope, Exit.void);
        const restart = Effect.gen(function* () {
          const again = yield* start(keeperMachine);
          yield* again.settings.updateSettings({ everywhere: app.entries() });
          const changes = yield* again.books.changes;
          yield* Stream.concat(Stream.make(undefined), changes).pipe(
            Stream.mapEffect(() => Effect.isSuccess(again.servers.state(serverId))),
            Stream.filter((isUp) => isUp),
            Stream.runHead,
          );
          return again;
        });
        yield* Effect.gen(function* () {
          yield* restart;
          assert.deepStrictEqual(yield* write, [false, false]);
          yield* back.servers.keepHolding(book, "second");
        }).pipe(Effect.scoped);

        // It was off for so long that nobody can be at work any more.
        const heldPath = keeperMachine.at("t3", "userdata", "beads-server", "moves.json");
        const held = yield* fs.readFileString(heldPath);
        yield* fs.writeFileString(heldPath, held.replace(/"until":\d+/, '"until":1'));
        yield* restart;
        yield* writeAgain;
        const late = yield* Effect.flip(back.servers.keepHolding(book, "second"));
        assert.match(late.message, /let the notes go meanwhile/);
      }).pipe(Effect.scoped),
    together,
  );

  it.effect.skipIf(!canServe)(
    "leaves nothing on a server of notes that arrived damaged there",
    () =>
      Effect.gen(function* () {
        const world = yield* makeWorld();
        const keeper = yield* start(yield* makeMachine(world));
        const laptop = yield* start(yield* makeMachine(world));
        const app = makeApp([keeper, laptop]);
        const serverId = yield* app.runServer(keeper);
        const { book } = yield* laptop.beads.setUp({ owner, ...names, place: machine }, quiet);
        yield* app.note(book);
        const folder = yield* laptop.folder;
        const { run, notes } = laptop.machine;
        yield* run(folder, ["create", "Lost on the way", "--id", "garden-lost"]);
        const before = yield* notes(folder);

        const keeperId = yield* keeper.books.machineId;
        const receive = world.links.get(keeperId)!;
        const { at, run: runThere } = keeper.machine;
        world.links.set(keeperId, (from, request) =>
          receive(from, request).pipe(
            Effect.tap(() =>
              request.kind === "bringIn"
                ? runThere(at("t3", "userdata", "beads-server", "books", serverId, "first"), [
                    "delete",
                    "garden-lost",
                    "--force",
                  ])
                : Effect.void,
            ),
          ),
        );
        const place = { kind: "server", serverId } as const;
        const { message } = yield* Effect.flip(
          laptop.beads.withBook(bookId, (now) =>
            laptop.mover.move(now, { place, database: "first", old: "delete" }, quiet),
          ),
        );
        assert.match(message, /garden-lost did not arrive the same/);
        assert.deepStrictEqual((yield* keeper.servers.state(serverId)).databases, []);
        assert.deepStrictEqual(yield* notes(folder), before);
        yield* run(folder, ["create", "Goes on"]);
      }).pipe(Effect.scoped),
    together,
  );
});
