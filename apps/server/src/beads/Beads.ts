/** Books on this machine: what there is, setting one up, taking over a found list, and stopping. */
import {
  type BeadsBook,
  type BeadsBookHere,
  type BeadsBookId,
  type BeadsBookMade,
  BeadsError,
  type BeadsFoundList,
  type BeadsOverview,
  type BeadsProgress,
  type BeadsSetUpInput,
  type BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { beadsBookId, type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsServers from "./BeadsServers.ts";
import * as BeadsUpdates from "./BeadsUpdates.ts";
import { heldFor } from "./listSwap.ts";
import { listBytes, listOf, listsBelow, type NoteList, readList } from "./noteLists.ts";
import { diskName, INIT_FLAGS, type Report } from "./parts.ts";

export class Beads extends Context.Service<
  Beads,
  {
    /** The overview now, and again after each change. */
    readonly overview: Stream.Stream<BeadsOverview, BeadsError>;
    readonly setUp: (
      input: BeadsSetUpInput,
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly takeOver: (input: BeadsTakeOverInput) => Effect.Effect<BeadsBookMade, BeadsError>;
    /** Brings a shared book to this machine that another one set up. */
    readonly connect: (bookId: BeadsBookId, report: Report) => Effect.Effect<void, BeadsError>;
    /** This machine lets go of a book. Its notes stay where they are. */
    readonly stop: (bookId: BeadsBookId) => Effect.Effect<void, BeadsError>;
    /** Does something with a book that is set up here, alone, and then reads it again. */
    readonly withBook: <A>(
      bookId: BeadsBookId,
      use: (book: BookRecord, folder: string) => Effect.Effect<A, BeadsError>,
    ) => Effect.Effect<A, BeadsError>;
    /** Streams a long action, which goes on when nobody listens any more. */
    readonly progress: <A>(
      action: (report: Report) => Effect.Effect<A, BeadsError>,
    ) => Stream.Stream<BeadsProgress<A>, BeadsError>;
  }
>()("t3/beads/Beads") {}

/** So many lists that belong to no book are opened. The others are named without a number. */
const MAX_COUNTED = 24;

const Place = Schema.Struct({ prefix: Schema.optional(Schema.String) });
const Identity = Schema.Struct({ sync_remote: Schema.optional(Schema.String) });
/** With these, bd writes a folder's new notes into another list and still counts the ones here. */
const Routing = Schema.Struct({
  "routing.mode": Schema.optional(Schema.String),
  "routing.contributor": Schema.optional(Schema.String),
});

const fail = (failure: BeadsError["failure"], message: string) =>
  new BeadsError({ failure, message });

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const git = yield* BeadsGit.BeadsGit;
  const servers = yield* BeadsServers.BeadsServers;
  const move = yield* BeadsMove.BeadsMove;
  const updates = yield* BeadsUpdates.BeadsUpdates;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const serverScope = yield* Effect.scope;

  const kindOf = Effect.fnUntraced(function* (list: NoteList) {
    if (!list.isOnDisk) return "server" as const;
    const { sync_remote } = yield* bd.read({ folder: list.folder, args: ["context"] }, Identity);
    return sync_remote ? ("git" as const) : ("machine" as const);
  });
  const prefixOf = (folder: string) =>
    Effect.map(bd.read({ folder, args: ["where"] }, Place), ({ prefix }) => prefix ?? null);

  const bookHere = Effect.fn("Beads.bookHere")(function* (
    book: BookRecord,
    hasProgram: boolean,
    machineId: string,
  ) {
    const nothing: BeadsBookHere = {
      bookId: book.id,
      state: "elsewhere",
      problem: null,
      folder: null,
      counts: null,
      bytes: null,
      conflicts: 0,
      syncedAt: null,
    };
    if (!takesPart(book, machineId)) return nothing;
    const { folder, list } = yield* books.here(book);
    if (folder === null) return nothing;
    const trouble = (problem: string): BeadsBookHere => ({
      ...nothing,
      folder,
      state: "trouble",
      problem,
    });
    if (!hasProgram) return trouble("The program bd (beads) is not on this machine.");
    const isOfPlace = list !== null && list.isOnDisk === (book.place.kind !== "server");
    if (!isOfPlace) {
      return book.place.kind === "machine"
        ? trouble(`There are no notes in ${folder} any more.`)
        : { ...nothing, folder, state: "missing" as const };
    }
    return yield* Effect.gen(function* () {
      const counts = yield* bd.counts(list.folder);
      const bytes = list.isOnDisk
        ? yield* listBytes(list.folder).pipe(Effect.provideContext(files))
        : null;
      const sent =
        book.place.kind === "git"
          ? yield* git.stateOf(book, list.folder)
          : { conflicts: 0, syncedAt: null, problem: null };
      return {
        ...nothing,
        ...sent,
        state: sent.problem === null ? ("ready" as const) : ("trouble" as const),
        folder: list.folder,
        counts,
        bytes,
      };
    }).pipe(Effect.catch((error) => Effect.succeed(trouble(error.message))));
  });

  const findLists = Effect.fn("Beads.findLists")(function* (
    used: ReadonlySet<string>,
    hasProgram: boolean,
  ) {
    const projects = yield* books.projects;
    const own = yield* Effect.forEach(
      projects,
      (project) => Effect.map(listOf(project.folder), (list) => ({ project, list })),
      { concurrency: 4 },
    );
    const near = yield* Effect.forEach(
      [...projects.map(({ folder }) => folder), books.notesFolder],
      listsBelow,
      { concurrency: 2 },
    );
    const found = new Map<string, { list: NoteList; projectId: BeadsFoundList["projectId"] }>();
    for (const list of near.flat()) found.set(list.folder, { list, projectId: null });
    for (const { project, list } of own) {
      if (list !== null) found.set(list.folder, { list, projectId: project.projectId });
    }
    const unused = [...found.values()].filter(({ list }) => !used.has(list.folder));
    return yield* Effect.forEach(
      unused,
      ({ list, projectId }, index) => {
        const unread: BeadsFoundList = {
          folder: list.folder,
          projectId,
          kind: list.isOnDisk ? "machine" : "server",
          prefix: null,
          counts: null,
        };
        return hasProgram && index < MAX_COUNTED
          ? Effect.all({
              kind: kindOf(list),
              prefix: prefixOf(list.folder),
              counts: bd.counts(list.folder),
            }).pipe(
              Effect.map((read): BeadsFoundList => ({ ...unread, ...read })),
              Effect.orElseSucceed(() => unread),
            )
          : Effect.succeed(unread);
      },
      { concurrency: 4 },
    );
  }, Effect.provideContext(files));

  const look = Effect.gen(function* () {
    const program = yield* bd.find;
    const machineId = yield* books.machineId;
    const here = yield* Effect.forEach(
      yield* books.all,
      (book) => bookHere(book, program !== null, machineId),
      { concurrency: 4 },
    );
    const copies = yield* updates.copies.pipe(Effect.orElseSucceed(() => []));
    const old = [...(yield* move.old), ...copies];
    const used = new Set([...here, ...old].flatMap(({ folder }) => folder ?? []));
    const found = yield* findLists(used, program !== null);
    return { bd: program, books: here, found, old } satisfies BeadsOverview;
  }).pipe(Effect.withSpan("Beads.look"));

  const overview: Beads["Service"]["overview"] = Stream.unwrap(
    Effect.map(books.changes, (changes) =>
      Stream.concat(Stream.make(undefined), changes).pipe(
        Stream.switchMap(() => Stream.fromEffect(look)),
        Stream.changesWith((left, right) => canonicalizeJson(left) === canonicalizeJson(right)),
      ),
    ),
  );

  /** A book of this machine alone. */
  const setUpHere = Effect.fn("Beads.setUpHere")(function* (
    { owner, database, prefix }: Omit<BeadsSetUpInput, "place">,
    folder: string,
    report: Report,
  ) {
    yield* report("making");
    yield* fs
      .makeDirectory(folder, { recursive: true })
      .pipe(Effect.mapError(() => fail("failed", `${folder} could not be made.`)));
    yield* bd.write({
      folder,
      args: ["init", ...INIT_FLAGS, "--database", diskName(database), "--prefix", prefix],
    });
    // bd copies a list by itself once the repository has a remote.
    yield* bd.write({ folder, args: ["config", "set", "backup.enabled", "false"] });
    yield* report("checking");
    yield* writesHere(folder);
    yield* bd.counts(folder);
    const book: BeadsBook = {
      owner,
      database,
      prefix: (yield* prefixOf(folder)) ?? prefix,
      place: { kind: "machine", machine: yield* books.machineId },
    };
    return { book };
  });

  const writesHere = Effect.fnUntraced(function* (folder: string) {
    const routing = yield* bd.read({ folder, args: ["config", "list"] }, Routing);
    if (routing["routing.mode"] === undefined) return;
    return yield* fail(
      "failed",
      `bd puts new notes of ${folder} into another list: ${routing["routing.contributor"] ?? "one it does not name"}.`,
    );
  });

  const setUp: Beads["Service"]["setUp"] = Effect.fn("Beads.setUp")(function* (input, report) {
    const bookId = beadsBookId(input.owner);
    return yield* Effect.gen(function* () {
      yield* report("checking");
      const { place, ...names } = input;
      const folder = yield* books.newFolder(input.owner, input.database);
      if (folder !== null) {
        const list = yield* readList(folder).pipe(Effect.provideContext(files));
        if (list !== null) {
          return yield* fail("exists", `There are notes in ${folder} already. Use those instead.`);
        }
      }
      if (place.kind === "server") return yield* servers.setUp({ ...names, place, folder }, report);
      if (folder === null) {
        return yield* fail("not_found", "This machine has no folder of this project.");
      }
      const made =
        place.kind === "git"
          ? yield* git.setUp({ ...names, place, folder }, report)
          : yield* setUpHere(names, folder, report);
      yield* books.keepFolder(bookId, folder);
      return made;
    }).pipe(books.alone(bookId), Effect.ensuring(books.changed));
  });

  const takeOverHere = Effect.fn("Beads.takeOverHere")(function* (
    owner: BeadsTakeOverInput["owner"],
    { folder, database }: NoteList,
  ) {
    yield* writesHere(folder);
    const prefix = yield* prefixOf(folder);
    if (prefix === null || database === null) {
      return yield* fail("failed", `bd does not say what the notes in ${folder} are called.`);
    }
    const machine = yield* books.machineId;
    return { book: { owner, database, prefix, place: { kind: "machine", machine } as const } };
  });

  /** Two books on one list would each move, send and stop the notes of the other. */
  const isOfAnother = (name: string) =>
    fail("exists", `These are the notes of ${name} already. Stop those first.`);
  const checkFolder = Effect.fnUntraced(function* (bookId: BeadsBookId, list: NoteList) {
    const machineId = yield* books.machineId;
    const real = (folder: string) =>
      fs.realPath(folder).pipe(Effect.orElseSucceed(() => path.resolve(folder)));
    const folder = yield* real(list.folder);
    for (const other of yield* books.all) {
      if (other.id === bookId || !takesPart(other, machineId)) continue;
      const there = (yield* books.here(other)).list;
      if (there === null || there.isOnDisk !== (other.place.kind !== "server")) continue;
      if ((yield* real(there.folder)) === folder) return yield* isOfAnother(other.owner.name);
    }
  });
  /** The same notes can also be reached through another folder. */
  const checkPlace = Effect.fnUntraced(function* (bookId: BeadsBookId, book: BeadsBook) {
    const { place, database } = book;
    const other = (yield* books.all).find(
      (one) =>
        one.id !== bookId &&
        ((place.kind === "git" && one.place.kind === "git" && one.place.url === place.url) ||
          (place.kind === "server" &&
            one.place.kind === "server" &&
            one.place.serverId === place.serverId &&
            one.database === database)),
    );
    if (other !== undefined) return yield* isOfAnother(other.owner.name);
  });

  const takeOver: Beads["Service"]["takeOver"] = Effect.fn("Beads.takeOver")(function* ({
    owner,
    folder: asked,
  }) {
    const bookId = beadsBookId(owner);
    return yield* Effect.gen(function* () {
      const folder = path.resolve(asked);
      const list = yield* readList(folder).pipe(Effect.provideContext(files));
      if (list === null) return yield* fail("not_found", `There are no notes in ${folder}.`);
      const held = yield* heldFor(folder).pipe(Effect.provideContext(files));
      if (held !== null) return yield* fail("failed", `These notes are held: ${held}`);
      yield* checkFolder(bookId, list);
      const kind = yield* kindOf(list);
      const made =
        kind === "git"
          ? yield* git.takeOver({ owner, list })
          : kind === "server"
            ? yield* servers.takeOver({ owner, list })
            : yield* takeOverHere(owner, list);
      yield* checkPlace(bookId, made.book).pipe(
        Effect.tapError(() => (kind === "git" ? git.stop(made.book, folder) : Effect.void)),
      );
      yield* books.keepFolder(bookId, folder);
      return made;
    }).pipe(books.alone(bookId), Effect.ensuring(books.changed));
  });

  const connect: Beads["Service"]["connect"] = Effect.fn("Beads.connect")(
    function* (bookId, report) {
      // Read only now that it is alone: a move that it waited for may have changed it.
      const book = yield* books.get(bookId);
      if (book.place.kind === "machine") {
        return yield* fail("failed", "These notes are kept on one machine only.");
      }
      yield* move.makeRoom(book);
      const { folder } = yield* books.here(book);
      if (folder === null) {
        return yield* fail("not_found", "This machine has no folder of this project.");
      }
      yield* (book.place.kind === "git" ? git : servers).connect(book, folder, report);
      yield* books.keepFolder(bookId, folder);
    },
    (effect, bookId) => effect.pipe(books.alone(bookId), Effect.ensuring(books.changed)),
  );

  const stop: Beads["Service"]["stop"] = Effect.fn("Beads.stop")(
    function* (bookId) {
      const book = yield* books.get(bookId);
      const { list } = yield* books.here(book);
      if (list !== null && book.place.kind !== "machine") {
        yield* (book.place.kind === "git" ? git : servers).stop(book, list.folder);
      }
      yield* books.keepFolder(bookId, null);
    },
    (effect, bookId) => effect.pipe(books.alone(bookId), Effect.ensuring(books.changed)),
  );

  const start = Effect.fn("Beads.progress")(function* <A>(
    action: (report: Report) => Effect.Effect<A, BeadsError>,
  ) {
    const queue = yield* Queue.unbounded<BeadsProgress<A>, BeadsError | Cause.Done>();
    yield* action((step) => Effect.asVoid(Queue.offer(queue, { type: "step", step }))).pipe(
      Effect.flatMap((result) => Queue.offer(queue, { type: "done", result })),
      Effect.matchCauseEffect({
        onSuccess: () => Queue.end(queue),
        onFailure: (cause) => Queue.failCause(queue, cause),
      }),
      Effect.forkIn(serverScope),
    );
    return Stream.fromQueue(queue);
  });

  const withBook = Effect.fn("Beads.withBook")(
    function* <A>(
      bookId: BeadsBookId,
      use: (book: BookRecord, folder: string) => Effect.Effect<A, BeadsError>,
    ) {
      const book = yield* books.get(bookId);
      const { list } = yield* books.here(book);
      if (list === null) {
        return yield* fail("not_found", "These notes are not set up on this machine.");
      }
      return yield* use(book, list.folder);
    },
    (effect, bookId) => effect.pipe(books.alone(bookId), Effect.ensuring(books.changed)),
  );

  return Beads.of({
    overview,
    setUp,
    takeOver,
    connect,
    stop,
    progress: (action) => Stream.unwrap(start(action)),
    withBook,
  });
});

export const layer = Layer.effect(Beads, make);
