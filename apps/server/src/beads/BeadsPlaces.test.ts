import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBook, BeadsNewPlace } from "@t3tools/contracts/beads";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { beadsBookId, noteBook, noteServer } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ServerSettings from "../serverSettings.ts";
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import {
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
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsServers from "./BeadsServers.ts";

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
  // Only the one that moves the notes can say that; to the other the server just says no.
  for (const said of mine.refused) assert.match(said, /is moving these|correct permissions/);

  const last = yield* laptop.machine.notes(folder);
  const seen = new Set(titles(last));
  assert.deepStrictEqual(
    mine.written.filter((title) => !seen.has(title)),
    [],
  );
  // What the keeper had not sent when the notes went to the laptop alone is still on it, in sight.
  for (const old of yield* keeper.mover.old) {
    for (const title of titles(yield* keeper.machine.notes(old.folder))) seen.add(title);
  }
  assert.deepStrictEqual(
    theirs.written.filter((title) => !seen.has(title)),
    [],
  );
  assert.isNotEmpty(theirs.written);
  assert.include(titles(last), "Look again");
  assert.strictEqual(last.facts.get("soil"), "Loose");
  assert.deepStrictEqual(last.entries.get(first), before);
  const commits = yield* commitsOf(laptop.machine, folder, first);
  assert.deepStrictEqual(commits.slice(-history.length), history);
  yield* Effect.logInfo(
    `COUNT ${mine.written.length} ${theirs.written.length} ${titles(last).length} ${mine.refused.length} ${theirs.refused.length} ${[...new Set(theirs.refused.map((x) => x.slice(0, 350)))].join("|")}`,
  );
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
});
