/** Takes notes to another place, and what a gone group or workspace leaves to its projects. */
import {
  BeadsBook,
  BeadsBookId,
  type BeadsBookMade,
  type BeadsDeleteOldInput,
  BeadsError,
  type BeadsGoneNotes,
  type BeadsMoveInput,
  type BeadsOldNotes,
} from "@t3tools/contracts/beads";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { bookOfProject, type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import { pinToken } from "@t3tools/shared/workspaces";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsAuthors from "./BeadsAuthors.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsServers from "./BeadsServers.ts";
import {
  copyList,
  folderBeside,
  hasUserSettings,
  heldFor,
  hold,
  isWaiting,
  MOVING,
  ONLY_TO_READ,
  putAside,
  release,
  removeBeside,
  type SwapStage,
  swapBack,
  swapLists,
} from "./listSwap.ts";
import { listBytes, type NoteList, readList } from "./noteLists.ts";
import {
  firstDifference,
  givenId,
  handOver,
  importText,
  isFinished,
  notArrived,
  readRecords,
  type Records,
  type Sent,
} from "./noteRecords.ts";
import { mergeNotes, readNotes as readForMerge, repairsOf } from "./notesMerge.ts";
import { applyRepairs, COPY_NAME, diskName, makeList, type Report } from "./parts.ts";
import { makeServerFolders } from "./serverFolders.ts";

export class BeadsMove extends Context.Service<
  BeadsMove,
  {
    /**
     * The old place stays the only one unless every entry and fact arrived the same. Agents cannot
     * write before the entry of the book names the new place, and without it the move is taken back.
     */
    readonly move: (
      book: BookRecord,
      input: Omit<BeadsMoveInput, "bookId">,
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly goneNotes: (book: BookRecord) => Effect.Effect<BeadsGoneNotes, BeadsError>;
    readonly give: (book: BookRecord, report: Report) => Effect.Effect<void, BeadsError>;
    /** What moves left here. */
    readonly old: Effect.Effect<ReadonlyArray<BeadsOldNotes>>;
    readonly deleteOld: (input: BeadsDeleteOldInput) => Effect.Effect<void, BeadsError>;
    /** Whether a list here is still the one of a place that the book has left. */
    readonly isLeftOver: (book: BookRecord, list: NoteList) => Effect.Effect<boolean, BeadsError>;
    /**
     * Another machine moved the book: what this one still has of the old place goes aside, so that
     * the folder is free for the new one. Called with `alone` held.
     */
    readonly makeRoom: (book: BookRecord) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsMove") {}

/** So long an app may take to note the new place. Then the old one is used again. */
const NOTING_TIME = "2 minutes";
const ASK_AGAIN_AFTER = "1 minute";
/** A server lets notes go that it hears nothing of for ten minutes. */
const SAY_IT_MOVES = "2 minutes";
/** bd itself waits five seconds each time. */
const TRIES_TO_HOLD = 12;
/** Each looks at all notes, and `bd` refuses what somebody else just changed in the same second. */
const TRIES_TO_BRING = 8;
/** In a folder of old notes: what this machine and the others had last, before it wrote on alone. */
const SHARED = "shared.jsonl";

const Pending = Schema.Struct({
  stage: Schema.Literals(["copying", "away", "in", "done"]),
  folder: Schema.String,
  old: Schema.String,
  fresh: Schema.String,
  from: BeadsBook,
  /** Until everything is compared only where it goes to. */
  made: BeadsBook,
  keepsOld: Schema.Boolean,
  /** Its name for the keepers of servers. */
  move: Schema.String,
});
type Pending = typeof Pending.Type;
/** What the keeper of a server still has to be told after a move that did not work out. */
const Owed = Schema.Struct({
  kind: Schema.Literals(["letGo", "takeBack"]),
  book: BeadsBook,
  move: Schema.String,
});
type Owed = typeof Owed.Type;
const State = Schema.Struct({
  /** Moves that are not at their end, also after this server was stopped in the middle of one. */
  moves: Schema.Record(Schema.String, Pending),
  old: Schema.Array(Schema.Struct({ bookId: BeadsBookId, folder: Schema.String })),
  /** The place that the list here was made for. An entry that names another one was moved elsewhere. */
  seen: Schema.Record(Schema.String, BeadsBook),
  /** Folders whose notes go aside, or went, until those of the new place are in them. */
  rooms: Schema.Record(
    Schema.String,
    Schema.Struct({
      folder: Schema.String,
      old: Schema.String,
      from: BeadsBook,
      isDone: Schema.Boolean,
    }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Lists put aside with notes that no other machine may have yet. */
  unsent: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  /** Notes that are in a project's list for certain, so they are never given twice. */
  given: Schema.Record(
    Schema.String,
    Schema.Struct({ entries: Schema.Array(Schema.String), facts: Schema.Array(Schema.String) }),
  ),
  owed: Schema.Array(Owed),
});
type State = typeof State.Type;
const NOTHING: State = {
  moves: {},
  old: [],
  seen: {},
  rooms: {},
  unsent: {},
  given: {},
  owed: [],
};
const NOT_GIVEN: State["given"][string] = { entries: [], facts: [] };
const StateJson = Schema.fromJsonString(State);
const decodeState = Schema.decodeEffect(StateJson);
const encodeState = Schema.encodeEffect(StateJson);

const Commit = Schema.Struct({ commit: Schema.String });
const Named = Schema.Struct({ name: Schema.String });
const Names = Schema.Array(Named);
const Statuses = Schema.Struct({
  built_in_statuses: Schema.optional(Names),
  custom_statuses: Schema.optional(Names),
});
const Types = Schema.Struct({
  core_types: Schema.optional(Names),
  custom_types: Schema.optional(Schema.Array(Schema.Union([Schema.String, Named]))),
});

const fail = (failure: BeadsError["failure"], message: string) =>
  new BeadsError({ failure, message });
const nameOf = (item: string | { readonly name: string }) =>
  typeof item === "string" ? item : item.name;
const isSamePlace = (
  left: Pick<BeadsBook, "place" | "database">,
  right: Pick<BeadsBook, "place" | "database">,
) =>
  left.database === right.database &&
  canonicalizeJson(left.place) === canonicalizeJson(right.place);
/** One repository has several spellings. */
const repository = (url: string) => url.replace(/^git\+/, "").replace(/(?:\.git)?\/*$/, "");
const withoutUnsent = ({ unsent }: State, bookId: string, folder: string): State["unsent"] => ({
  ...unsent,
  [bookId]: (unsent[bookId] ?? []).filter((one) => one !== folder),
});
const withoutKey = <Value>(record: Readonly<Record<string, Value>>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const bookOf = ({ owner, database, prefix, place }: BeadsBook): BeadsBook => ({
  owner,
  database,
  prefix,
  place,
});

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const authors = yield* BeadsAuthors.BeadsAuthors;
  const git = yield* BeadsGit.BeadsGit;
  const servers = yield* BeadsServers.BeadsServers;
  const { removeOldConnection } = yield* makeServerFolders;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const serverScope = yield* Effect.scope;
  const statePath = path.join(config.stateDir, "beads-moves.json");
  const writing = yield* Semaphore.make(1);
  const asking = yield* Semaphore.make(1);
  const askAgain = yield* Queue.sliding<void>(1);

  const readState = fs.exists(statePath).pipe(
    Effect.flatMap((isThere) =>
      isThere ? Effect.flatMap(fs.readFileString(statePath), decodeState) : Effect.succeed(NOTHING),
    ),
    // Never taken for an empty one: it may say that a move is in the middle.
    Effect.mapError(() => fail("failed", `${statePath} could not be read.`)),
  );
  const changeState = Effect.fn("BeadsMove.changeState")(
    function* (change: (state: State) => State) {
      const contents = yield* encodeState(change(yield* readState));
      yield* writeFileStringAtomically({ filePath: statePath, contents }).pipe(
        Effect.provideContext(files),
      );
    },
    Effect.mapError(() => fail("failed", "What mt3 does with these notes could not be noted.")),
    writing.withPermits(1),
  );
  const notePending = (bookId: string, pending: Pending) =>
    changeState((state) => ({ ...state, moves: { ...state.moves, [bookId]: pending } }));
  const forgetPending = (bookId: string) =>
    changeState((state) => ({ ...state, moves: withoutKey(state.moves, bookId) }));
  const noteSeen = (bookId: string, book: BeadsBook) =>
    changeState((state) => ({ ...state, seen: { ...state.seen, [bookId]: bookOf(book) } }));

  /* Reading a list, and holding it still. */

  const unread = () => fail("failed", "The notes could not be read.");
  const exported = Effect.fn("BeadsMove.exported")(
    function* (folder: string) {
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-beads-" });
      const file = path.join(directory, "notes.jsonl");
      yield* bd.write({ folder, args: ["--readonly", "export", "--all", "--output", file] });
      return yield* fs.readFileString(file);
    },
    Effect.scoped,
    Effect.mapError((error) => (error._tag === "BeadsError" ? error : unread())),
  );
  const readNotes = Effect.fn("BeadsMove.readNotes")(function* (folder: string) {
    return yield* readRecords(yield* exported(folder)).pipe(Effect.mapError(unread));
  });
  const commitOf = (folder: string) =>
    Effect.map(bd.read({ folder, args: ["vc", "status"] }, Commit), ({ commit }) => commit);
  const has = (folder: string, commit: string) =>
    bd.write({ folder, args: ["--readonly", "diff", commit, "HEAD"] }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  const snapshot = (folder: string) =>
    Effect.all({ commit: commitOf(folder), records: readNotes(folder) });

  /**
   * No `bd` writes to this list afterwards, whoever calls it. New ones see the mark; for those that
   * were already at work bd is asked for a lock that it gives only when no other `bd` has the list open.
   * It then refuses the call itself because of the mark, which shows that this version knows it.
   */
  const holdStill = Effect.fn("BeadsMove.holdStill")(function* (folder: string, reason: string) {
    yield* hold(folder, reason).pipe(Effect.provideContext(files));
    for (let tries = 0; tries < TRIES_TO_HOLD; tries += 1) {
      const said = yield* bd
        .write({ folder, args: ["backup", "restore", path.join(folder, ".beads", "no-backup")] })
        .pipe(
          Effect.as(""),
          Effect.catch(({ message }) => Effect.succeed(message)),
        );
      if (said.includes("freeze marker")) return;
      if (!/other bd commands|gate busy/.test(said)) {
        return yield* fail(
          "failed",
          `This version of bd cannot hold notes still. Update it first. ${said}`.trim(),
        );
      }
    }
    return yield* fail("failed", "An agent is still writing these notes. Try again in a moment.");
  });
  const letGo = (folder: string) => release(folder).pipe(Effect.provideContext(files));

  /* Moving. */

  /**
   * bd's own way, with the whole history. `bd backup init` replaces the backup that a list has, so the
   * held one is copied first, and nothing in it changes even if this server stops right now.
   */
  const backUp = Effect.fn("BeadsMove.backUp")(function* (folder: string, fresh: string) {
    const copy = path.join(fresh, "copy");
    const backup = path.join(fresh, "backup");
    yield* copyList(folder, copy).pipe(Effect.provideContext(files));
    const call = (...args: ReadonlyArray<string>) =>
      bd.write({ folder: copy, args: ["backup", ...args], timeout: "10 minutes" });
    yield* call("init", backup);
    yield* call("sync").pipe(Effect.ensuring(Effect.ignore(call("remove"), { log: true })));
    return backup;
  });

  /** A list of its own in `fresh`, with everything that the backup holds. */
  const restore = Effect.fn("BeadsMove.restore")(function* (
    fresh: string,
    backup: string,
    { database, prefix }: Pick<BeadsBook, "database" | "prefix">,
  ) {
    yield* makeList(bd, {
      folder: fresh,
      args: ["--database", diskName(database), "--prefix", prefix],
    });
    yield* bd.write({
      folder: fresh,
      args: ["backup", "restore", "--force", backup],
      timeout: "10 minutes",
    });
    yield* bd.write({ folder: fresh, args: ["backup", "remove"] });
  });

  /** Whoever cannot be reached right now is asked again. */
  const settleOwed: Effect.Effect<void, BeadsError> = Effect.gen(function* () {
    for (const one of (yield* readState).owed) {
      const { kind, book, move: name } = one;
      const isDone = yield* (
        kind === "letGo" ? servers.letGo(book, name, false) : servers.takeBack(book, name)
      ).pipe(
        Effect.as(true),
        Effect.catch(({ message }) =>
          Effect.as(Effect.logWarning("A server for notes waits for a word", { message }), false),
        ),
      );
      if (!isDone) continue;
      yield* changeState((state) => ({
        ...state,
        owed: state.owed.filter((other) => other.kind !== kind || other.move !== name),
      }));
    }
    if ((yield* readState).owed.length > 0) yield* Queue.offer(askAgain, undefined);
  }).pipe(asking.withPermits(1));

  /**
   * The state before the move, from wherever it stopped. Of what was made on a server only that goes away
   * which no app was told of: a machine may use it already once it was.
   */
  const takeBack = Effect.fn("BeadsMove.takeBack")(function* (bookId: string, pending: Pending) {
    const { stage, folder, old, fresh, from, made, move: name } = pending;
    if (stage !== "copying") {
      yield* swapBack({ folder, old, fresh }, stage, (next) =>
        notePending(bookId, { ...pending, stage: next }),
      );
    }
    yield* git.forgetOthers(from);
    yield* letGo(folder);
    yield* changeState((state) => ({
      ...state,
      owed: [
        ...state.owed,
        ...(from.place.kind === "server"
          ? [{ kind: "letGo", book: from, move: name } as const]
          : []),
        ...(made.place.kind === "server" && stage !== "done" && !isSamePlace(from, made)
          ? [{ kind: "takeBack", book: made, move: name } as const]
          : []),
      ],
    }));
    for (const beside of [fresh, old]) {
      if (beside !== "") yield* Effect.ignore(removeBeside(beside), { log: true });
    }
    yield* forgetPending(bookId);
  }, Effect.provideContext(files));

  /** What is put aside is not sent any more, and the key of its place is forgotten. The notes stay. */
  const endSending = Effect.fn("BeadsMove.endSending")(function* (from: BeadsBook, old: string) {
    if (from.place.kind === "machine") return;
    yield* release(old);
    yield* (from.place.kind === "git" ? git.stop(from, old) : servers.forgetKey(from, old)).pipe(
      Effect.ignore({ log: true }),
    );
  }, Effect.provideContext(files));

  /** The entry names the new place: agents may write there, and the old notes are only to read. */
  const finish = Effect.fn("BeadsMove.finish")(function* (bookId: BeadsBookId, pending: Pending) {
    const { folder, old, fresh, from, made, keepsOld, move: name } = pending;
    if (from.place.kind === "server") {
      // Otherwise its keeper sees in the entry that they were moved.
      yield* servers.letGo(from, name, true).pipe(Effect.ignore({ log: true }));
    }
    yield* endSending(from, old);
    yield* git.forgetOthers(made);
    yield* servers.settled(made, folder).pipe(Effect.ignore({ log: true }));
    // What cannot be deleted stays in sight, and so does what is more than a connection to a server.
    const remove =
      from.place.kind === "server"
        ? removeOldConnection(old)
        : keepsOld || (yield* hasUserSettings(old))
          ? Effect.succeed(false)
          : Effect.isSuccess(removeBeside(old));
    const isDeleted = yield* remove;
    if (!isDeleted) {
      yield* hold(old, ONLY_TO_READ);
      yield* changeState((state) => ({
        ...state,
        old: [...state.old.filter((one) => one.folder !== old), { bookId, folder: old }],
      }));
    }
    yield* noteSeen(bookId, made);
    yield* letGo(folder);
    yield* forgetPending(bookId);
    yield* Effect.ignore(removeBeside(fresh), { log: true });
  }, Effect.provideContext(files));

  const isNoted = (bookId: BeadsBookId, made: BeadsBook) =>
    Effect.map(books.all, (all) =>
      all.some((book) => book.id === bookId && isSamePlace(book, made)),
    );

  /** Waits for the app to note the new place. */
  const settle = Effect.fn("BeadsMove.settle")(function* (bookId: BeadsBookId, pending: Pending) {
    const changes = yield* books.changes;
    const noted = yield* Stream.concat(Stream.make(undefined), changes).pipe(
      Stream.mapEffect(() => isNoted(bookId, pending.made)),
      Stream.filter((isIt) => isIt),
      Stream.runHead,
      Effect.timeoutOption(NOTING_TIME),
    );
    if (Option.isSome(noted)) return yield* finish(bookId, pending);
    yield* takeBack(bookId, pending);
    yield* settleOwed;
  }, Effect.scoped);

  const settleLater = (bookId: BeadsBookId, pending: Pending) =>
    settle(bookId, pending).pipe(
      books.alone(bookId),
      Effect.ensuring(books.changed),
      Effect.ignore({ log: true }),
      Effect.forkIn(serverScope, { startImmediately: true }),
    );

  const move: BeadsMove["Service"]["move"] = Effect.fn("BeadsMove.move")(function* (
    book,
    { place, database, old: whatOfOld },
    report,
  ) {
    yield* report("checking");
    const { list } = yield* books.here(book);
    if (list === null) {
      return yield* fail("not_found", "These notes are not set up on this machine.");
    }
    if (!(yield* books.isOfPlace(book, list))) {
      return yield* fail(
        "failed",
        "The notes here are of a place that they have left. Connect them first.",
      );
    }
    const { folder } = list;
    if (book.gone !== null) return yield* fail("failed", "These notes are only to read.");
    if (place.kind === "server" && book.place.kind === "server") {
      if (place.serverId === book.place.serverId) {
        return yield* fail("failed", "These notes are on this server already.");
      }
    }
    if (
      place.kind === "git" &&
      book.place.kind === "git" &&
      place.repository.kind === "existing" &&
      repository(place.repository.url.trim()) === repository(book.place.url)
    ) {
      return yield* fail("failed", "These notes are in this repository already.");
    }
    // Before anything is held or copied.
    if (place.kind === "server") yield* servers.checkReach(place.serverId);
    if (book.place.kind === "server" && whatOfOld === "delete") {
      return yield* fail("failed", "mt3 deletes no notes on a server. Keep the old ones.");
    }
    if ((yield* readState).moves[book.id] !== undefined) {
      return yield* fail("failed", "These notes are being moved already. Start mt3 again.");
    }
    if (book.place.kind === "git") {
      // What other machines sent has to be here, and a choice of the user comes first.
      const { conflicts } = yield* git.sync(book, folder, report);
      if (conflicts > 0) {
        return yield* fail("failed", "Two machines changed the same note. Choose one first.");
      }
    }
    const beside = (kind: "new" | "old") =>
      folderBeside(folder, kind).pipe(Effect.provideContext(files));
    const names = { owner: book.owner, database, prefix: book.prefix };
    const from = bookOf(book);
    const isFromServer = from.place.kind === "server";
    const fresh = yield* beside("new");
    const name = pinToken(`${yield* books.machineId}/${fresh}`);
    const started: Pending = {
      stage: "copying",
      folder,
      old: yield* beside("old"),
      fresh,
      from,
      // Before it is made, so that it can be taken back wherever this stops.
      made: place.kind === "server" ? { ...names, place } : from,
      keepsOld: whatOfOld === "keep",
      move: name,
    };
    const { old } = started;
    yield* notePending(book.id, started);

    /** What is there although the move did not work out. */
    let stays = "";
    const copy = Effect.gen(function* () {
      if (isFromServer) {
        yield* hold(folder, MOVING).pipe(Effect.provideContext(files));
        yield* servers.hold(from, name);
      } else yield* holdStill(folder, MOVING);
      yield* report("copying");
      const before = yield* snapshot(folder);
      let backup = path.join(fresh, "backup");
      if (isFromServer) yield* servers.copyOut(from, name, backup);
      else backup = yield* backUp(folder, fresh);
      yield* restore(fresh, backup, names);
      // The folder has the notes already: both take them along with their history.
      const made: BeadsBookMade =
        place.kind === "git"
          ? yield* git.setUp({ ...names, place, folder: fresh }, report)
          : place.kind === "server"
            ? yield* servers.setUp({ ...names, place, folder: fresh }, report)
            : { book: { ...names, place: { kind: "machine", machine: yield* books.machineId } } };
      if (made.book.place.kind === "git") stays = BeadsGit.copyStays(made.book.place.url);
      yield* report("comparing");
      const arrived = yield* snapshot(fresh);
      const isWhole = arrived.commit === before.commit || (yield* has(fresh, before.commit));
      if (!isWhole) {
        return yield* fail("failed", "The history did not arrive. The notes stay where they are.");
      }
      const different = firstDifference(before.records, arrived.records);
      if (different !== null) {
        return yield* fail(
          "failed",
          `${different} did not arrive the same. The notes stay where they are.`,
        );
      }
      const after = yield* snapshot(folder);
      if (
        after.commit !== before.commit ||
        firstDifference(before.records, after.records) !== null
      ) {
        return yield* fail("failed", "Somebody changed the notes meanwhile. Try it again.");
      }
      if (isFromServer) yield* servers.keepHolding(from, name);
      yield* report("switching");
      const pending = { ...started, made: bookOf(made.book) };
      yield* swapLists({ folder, old, fresh }, (stage) =>
        notePending(book.id, { ...pending, stage }),
      ).pipe(Effect.provideContext(files), Effect.uninterruptible);
      return { made, pending: { ...pending, stage: "done" as SwapStage } };
    }).pipe(
      // Races only so that it ends with the copying. Whether the notes were held all the time is asked above.
      Effect.raceFirst(
        isFromServer
          ? Effect.sleep(SAY_IT_MOVES).pipe(
              Effect.andThen(Effect.ignore(servers.keepHolding(from, name))),
              Effect.forever,
            )
          : Effect.never,
      ),
      Effect.mapError((error) =>
        stays === "" ? error : fail(error.failure, `${error.message} ${stays}`),
      ),
    );
    const { made, pending } = yield* copy.pipe(
      Effect.onError(() =>
        Effect.gen(function* () {
          const left = (yield* readState).moves[book.id];
          if (left === undefined) return;
          yield* takeBack(book.id, left);
          yield* settleOwed;
        }).pipe(Effect.ignore({ log: true })),
      ),
    );
    // Waits for the lock that this call still has, so nothing else comes between.
    yield* settleLater(book.id, pending);
    return made;
  });

  /* A book that another machine moved. */

  /** Whether the list in a folder is the one of the book's place. */
  const isOf = Effect.fn("BeadsMove.isOf")(function* (book: BookRecord, list: NoteList) {
    if (!(yield* books.isOfPlace(book, list))) return false;
    if (book.place.kind === "server") return true;
    if (book.place.kind === "machine") return book.place.machine === (yield* books.machineId);
    const url = yield* git.repositoryOf(list.folder).pipe(Effect.orElseSucceed(() => null));
    return url !== null && repository(url) === repository(book.place.url);
  });

  const isLeftOver: BeadsMove["Service"]["isLeftOver"] = Effect.fn("BeadsMove.isLeftOver")(
    function* (book, list) {
      const before = (yield* readState).seen[book.id];
      if (before === undefined || isSamePlace(before, book)) return false;
      return !(yield* isOf(book, list));
    },
  );

  /** Holds a list that is not of the book's place any more. Null when there is none. */
  const newRoom = Effect.fn("BeadsMove.newRoom")(function* (book: BookRecord) {
    const { seen, moves } = yield* readState;
    const before = seen[book.id];
    const { list } = yield* books.here(book);
    if (list === null || moves[book.id] !== undefined) return null;
    if (before !== undefined && isSamePlace(before, book)) return null;
    if (yield* isOf(book, list)) return yield* Effect.as(noteSeen(book.id, book), null);
    // Notes of the user's own that never were this book's. They stay where they are.
    if (before === undefined) return null;
    const { folder } = list;
    yield* list.isOnDisk ? holdStill(folder, MOVING) : hold(folder, MOVING);
    const old = yield* folderBeside(folder, "old");
    if (before.place.kind === "git") {
      // Only the mirror knows it, which is forgotten with the sending.
      yield* git.lastShared(before, path.join(old, SHARED)).pipe(Effect.ignore({ log: true }));
    }
    const room = { folder, old, from: before, isDone: false };
    // First, so that they are in sight wherever this stops.
    yield* changeState((state) => ({
      ...state,
      rooms: { ...state.rooms, [book.id]: room },
      ...(list.isOnDisk
        ? {
            old: [...state.old, { bookId: book.id, folder: old }],
            unsent: { ...state.unsent, [book.id]: [...(state.unsent[book.id] ?? []), old] },
          }
        : {}),
    }));
    return room;
  }, Effect.provideContext(files));

  const finishRoom = Effect.fn("BeadsMove.finishRoom")(function* (
    bookId: BeadsBookId,
    room: State["rooms"][string],
  ) {
    const { folder, old, from } = room;
    yield* putAside(folder, old);
    yield* endSending(from, old);
    const isGone = from.place.kind === "server" && (yield* removeOldConnection(old));
    if (!isGone) yield* hold(old, ONLY_TO_READ);
    const isKnown = (state: State) => state.old.some((one) => one.folder === old);
    yield* changeState((state) => ({
      ...state,
      seen: withoutKey(state.seen, bookId),
      rooms: { ...state.rooms, [bookId]: { ...room, isDone: true } },
      old: isGone || isKnown(state) ? state.old : [...state.old, { bookId, folder: old }],
    }));
    yield* books.changed;
  }, Effect.provideContext(files));

  /** The folder has notes again, or never will. Then it stays held: an agent may still know it. */
  const closeRoom = Effect.fn("BeadsMove.closeRoom")(function* (bookId: BeadsBookId) {
    const room = (yield* readState).rooms[bookId];
    if (room === undefined) return;
    if (!room.isDone) yield* finishRoom(bookId, room);
    yield* changeState((state) => ({ ...state, rooms: withoutKey(state.rooms, bookId) }));
    yield* books.changed;
  }, Effect.provideContext(files));

  const makeRoom: BeadsMove["Service"]["makeRoom"] = Effect.fn("BeadsMove.makeRoom")(function* (
    book,
  ) {
    const before = (yield* readState).rooms[book.id];
    if (before?.isDone) {
      if (yield* isWaiting(before.folder)) return;
      yield* closeRoom(book.id);
    }
    const room = before?.isDone === false ? before : yield* newRoom(book);
    if (room !== null) yield* finishRoom(book.id, room);
  }, Effect.provideContext(files));

  /** What an agent here wrote after the last sending, and before this machine heard of the move. */
  const bringUnsent = Effect.fn("BeadsMove.bringUnsent")(function* (
    book: BookRecord,
    folder: string,
    old: string,
  ) {
    const read = (text: string) => Effect.try({ try: () => readForMerge(text), catch: unread });
    const mine = yield* exported(old);
    const here = yield* read(mine);
    // bd sends no short-lived note anywhere, so those are on this machine alone in any case.
    const shortLived = [
      ...(yield* readRecords(mine).pipe(Effect.mapError(unread))).entries.values(),
    ].filter(({ ephemeral }) => ephemeral === true);
    const shared = yield* fs.readFileString(path.join(old, SHARED)).pipe(
      Effect.flatMap(read),
      Effect.orElseSucceed(() => null),
    );
    const isSent = shared === null && (yield* has(folder, yield* commitOf(old)));
    const base = isSent ? here : shared;
    const directory = yield* fs
      .makeTempDirectoryScoped({ prefix: "t3-beads-" })
      .pipe(Effect.mapError(unread));
    for (let tries = 0; tries < TRIES_TO_BRING; tries += 1) {
      const now = yield* DateTime.now;
      const text = yield* exported(folder);
      const there = yield* read(text);
      const known = (yield* readRecords(text).pipe(Effect.mapError(unread))).entries;
      const entries = shortLived.filter(({ id }) => !known.has(id));
      const { notes } = mergeNotes({
        base,
        here,
        there,
        answers: "keepBoth",
        prefix: book.prefix,
        now: DateTime.formatIso(now),
      });
      const repairs = repairsOf(there, notes, now);
      // Only a look that finds nothing left to bring ends it.
      if (entries.length === 0 && repairs === null) {
        yield* changeState((state) => ({ ...state, unsent: withoutUnsent(state, book.id, old) }));
        return yield* books.changed;
      }
      yield* importInto(folder, { entries, facts: new Map() });
      if (repairs !== null) {
        const file = path.join(directory, "repairs.jsonl");
        yield* applyRepairs(bd, { folder, repairs, file, allowStale: false }).pipe(
          Effect.provideContext(files),
        );
      }
    }
    return yield* fail("failed", "Notes of this machine did not arrive.");
  }, Effect.scoped);

  const importInto = Effect.fn("BeadsMove.importInto")(
    function* (folder: string, records: Sent) {
      if (records.entries.length === 0 && records.facts.size === 0) return;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-beads-" });
      const file = path.join(directory, "notes.jsonl");
      yield* fs.writeFileString(file, importText(records));
      yield* bd.write({ folder, args: ["import", file], timeout: "10 minutes" });
    },
    Effect.scoped,
    Effect.mapError((error) =>
      error._tag === "BeadsError" ? error : fail("failed", "The notes could not be passed on."),
    ),
  );

  /** Brings this machine in line with the entry of a book. */
  const follow = Effect.fn("BeadsMove.follow")(function* (bookId: BeadsBookId) {
    const book = (yield* books.all).find(({ id }) => id === bookId);
    const state = yield* readState;
    if (book === undefined || state.moves[bookId] !== undefined) {
      if (book === undefined) {
        yield* closeRoom(bookId);
        if (state.seen[bookId] !== undefined) {
          yield* changeState((now) => ({ ...now, seen: withoutKey(now.seen, bookId) }));
        }
      }
      return;
    }
    if (!takesPart(book, yield* books.machineId)) yield* closeRoom(bookId);
    yield* makeRoom(book);
    const { list } = yield* books.here(book);
    if (list === null) return;
    yield* closeRoom(bookId);
    const unsent = state.unsent[bookId] ?? [];
    if (unsent.length > 0 && (yield* isOf(book, list))) {
      for (const folder of unsent) {
        // The user may have deleted it by hand.
        if ((yield* readList(folder)) !== null) yield* bringUnsent(book, list.folder, folder);
      }
    }
    const reason = yield* heldFor(list.folder);
    const isOver = book.gone === "given" || book.gone === "kept";
    if (isOver && reason === null) yield* hold(list.folder, ONLY_TO_READ);
    // A workspace that was brought back. Until the user chose, giving holds them itself.
    if (book.gone === null && reason === ONLY_TO_READ) yield* letGo(list.folder);
  }, Effect.provideContext(files));

  const followAll = Effect.gen(function* () {
    const state = yield* readState;
    const ids = new Set([
      ...(yield* books.all).map(({ id }) => id),
      ...Object.keys(state.seen),
      ...Object.keys(state.rooms),
    ]);
    yield* Effect.forEach(
      ids,
      (id) => follow(id).pipe(books.alone(id), Effect.ignore({ log: true })),
      { concurrency: 4, discard: true },
    );
  }).pipe(Effect.ignore({ log: true }));

  /* A group or workspace that is gone. */

  /** What of these notes goes to which project here. */
  const planOf = Effect.fn("BeadsMove.planOf")(function* (book: BookRecord, all: Records) {
    const { [book.id]: given = NOT_GIVEN } = (yield* readState).given;
    const isGiven = { entries: new Set(given.entries), facts: new Set(given.facts) };
    const open = [...all.entries.values()].filter(
      (entry) => !isFinished(entry) && !isGiven.entries.has(entry.id),
    );
    const facts = new Map([...all.facts].filter(([key]) => !isGiven.facts.has(key)));
    const found = yield* authors.find({
      owner: book.owner,
      writers: new Set(open.flatMap(({ created_by }) => created_by ?? [])),
      facts,
    });
    const projects = yield* books.projects;
    const parts = new Map<
      string,
      {
        readonly project: BeadsBooks.ProjectHere;
        readonly sessions: Set<string>;
        readonly entries: Set<string>;
        readonly facts: Set<string>;
      }
    >();
    const partOf = (author: BeadsAuthors.Author | undefined) => {
      const project = projects.find(({ projectId }) => projectId === author?.projectId);
      if (author === undefined || project === undefined) return null;
      const part = parts.get(project.projectId) ?? {
        project,
        sessions: new Set<string>(),
        entries: new Set<string>(),
        facts: new Set<string>(),
      };
      part.sessions.add(author.session);
      parts.set(project.projectId, part);
      return part;
    };
    for (const { id, created_by: writer } of open) {
      partOf(writer === undefined ? undefined : found.writers.get(writer))?.entries.add(id);
    }
    for (const key of facts.keys()) partOf(found.facts.get(key))?.facts.add(key);
    return [...parts.values()];
  });

  const goneNotes: BeadsMove["Service"]["goneNotes"] = Effect.fn("BeadsMove.goneNotes")(
    function* (book) {
      const { list } = yield* books.here(book);
      if (list === null) {
        return yield* fail("not_found", "These notes are not set up on this machine.");
      }
      const all = yield* readNotes(list.folder);
      const plan = yield* planOf(book, all);
      const projectOf = new Map(
        plan.flatMap(({ project, entries }) =>
          [...entries].map((id) => [id, project.projectId] as const),
        ),
      );
      const links = [...projectOf].flatMap(([id, project]) =>
        (all.entries.get(id)?.dependencies ?? []).filter(({ depends_on_id: other }) => {
          const to = all.entries.get(other);
          return to !== undefined && !isFinished(to) && projectOf.get(other) !== project;
        }),
      );
      return {
        projects: plan.map(({ project, sessions, entries, facts }) => ({
          projectId: project.projectId,
          sessions: [...sessions].sort(),
          open: entries.size,
          facts: facts.size,
        })),
        finished: [...all.entries.values()].filter(isFinished).length,
        links: links.length,
      };
    },
  );

  const give: BeadsMove["Service"]["give"] = Effect.fn("BeadsMove.give")(function* (book, report) {
    if (book.owner.kind === "project") {
      return yield* fail("failed", "Only notes of a group or workspace can go to projects.");
    }
    yield* report("checking");
    const { list } = yield* books.here(book);
    if (list === null) {
      return yield* fail("not_found", "These notes are not set up on this machine.");
    }
    const { folder } = list;
    const before = yield* heldFor(folder).pipe(Effect.provideContext(files));
    if (book.place.kind === "git" && before === null) yield* git.sync(book, folder, report);
    yield* Effect.gen(function* () {
      yield* holdStill(folder, ONLY_TO_READ);
      const all = yield* readNotes(folder);
      const plan = yield* planOf(book, all);
      const everyBook = yield* books.all;
      // Two projects can share one book, and links between their notes then stay links.
      const targets = new Map<
        BeadsBookId,
        { readonly book: BookRecord; readonly entries: Set<string>; readonly facts: Set<string> }
      >();
      for (const { project, entries, facts } of plan) {
        const target = bookOfProject(everyBook, project);
        if (target === null) continue;
        const part = targets.get(target.id) ?? {
          book: target,
          entries: new Set<string>(),
          facts: new Set<string>(),
        };
        for (const id of entries) part.entries.add(id);
        for (const key of facts) part.facts.add(key);
        targets.set(target.id, part);
      }
      const whereIs = (id: string) => {
        const entry = all.entries.get(id);
        if (entry !== undefined && isFinished(entry)) return "finished, in the old notes";
        const target = [...targets.values()].find(({ entries }) => entries.has(id));
        return target === undefined || entry === undefined
          ? "in the old notes"
          : `now ${givenId(book.id, target.book.prefix, entry, (other) => target.entries.has(other))} in the notes of ${target.book.owner.name}`;
      };
      for (const target of targets.values()) {
        yield* giveTo({ from: book, all, target, whereIs, report }).pipe(
          books.alone(target.book.id),
        );
      }
    }).pipe(
      // Nothing came of it, so agents that still have these notes write on.
      Effect.onError(() =>
        before === null ? letGo(folder).pipe(Effect.ignore({ log: true })) : Effect.void,
      ),
    );
  });

  const giveTo = Effect.fn("BeadsMove.giveTo")(function* ({
    from,
    all,
    target,
    whereIs,
    report,
  }: {
    readonly from: BookRecord;
    readonly all: Records;
    readonly target: {
      readonly book: BookRecord;
      readonly entries: ReadonlySet<string>;
      readonly facts: ReadonlySet<string>;
    };
    readonly whereIs: (id: string) => string;
    readonly report: Report;
  }) {
    const { list } = yield* books.here(target.book);
    // They wait in the old notes until the project has notes here.
    if (list === null || !(yield* isOf(target.book, list))) return;
    const { folder } = list;
    const statuses = yield* bd.read({ folder, args: ["statuses"] }, Statuses);
    const types = yield* bd.read({ folder, args: ["types"] }, Types);
    const named = (...lists: ReadonlyArray<ReadonlyArray<string | { name: string }> | undefined>) =>
      new Set(lists.flatMap((items) => (items ?? []).map(nameOf)));
    yield* report("copying");
    const sent = handOver({
      from: { bookId: from.id, name: from.owner.name },
      all,
      entries: target.entries,
      facts: target.facts,
      to: {
        prefix: target.book.prefix,
        statuses: named(statuses.built_in_statuses, statuses.custom_statuses),
        types: named(types.core_types, types.custom_types),
        records: yield* readNotes(folder),
      },
      whereIs,
    });
    yield* importInto(folder, sent);
    yield* report("comparing");
    const missing = notArrived(sent, yield* readNotes(folder));
    if (missing !== null) {
      return yield* fail(
        "failed",
        `${missing} did not arrive the same in the notes of ${target.book.owner.name}. The old notes are as before.`,
      );
    }
    yield* changeState((state) => {
      const before = state.given[from.id] ?? NOT_GIVEN;
      const given = {
        entries: [...new Set([...before.entries, ...target.entries])],
        facts: [...new Set([...before.facts, ...target.facts])],
      };
      return { ...state, given: { ...state.given, [from.id]: given } };
    });
    yield* books.changed;
  });

  /* What is left behind. */

  const old: BeadsMove["Service"]["old"] = Effect.gen(function* () {
    const state = yield* readState;
    const there = yield* Effect.filter(state.old, ({ folder }) =>
      Effect.map(readList(folder), (list) => list !== null),
    );
    return yield* Effect.forEach(there, ({ bookId, folder }) =>
      Effect.map(listBytes(folder), (bytes) => ({ bookId, folder, bytes })),
    );
  }).pipe(
    Effect.provideContext(files),
    Effect.catch((error) =>
      Effect.as(Effect.logWarning("Old notes could not be listed", { error }), []),
    ),
    Effect.withSpan("BeadsMove.old"),
  );

  const deleteOld: BeadsMove["Service"]["deleteOld"] = Effect.fn("BeadsMove.deleteOld")(
    function* ({ bookId, folder }) {
      const state = yield* readState;
      if (state.old.some((one) => one.bookId === bookId && one.folder === folder)) {
        const book = (yield* books.all).find(({ id }) => id === bookId);
        if (state.unsent[bookId]?.includes(folder) && book && book.place.kind !== "machine") {
          return yield* fail("failed", "Notes in there are on no other machine yet.");
        }
        yield* removeBeside(folder);
        return yield* changeState((now) => ({
          ...now,
          old: now.old.filter((one) => one.folder !== folder),
          unsent: withoutUnsent(now, bookId, folder),
        }));
      }
      const book = yield* books.get(bookId);
      const { list } = yield* books.here(book);
      const isLeft = book.gone === "given" || book.gone === "kept";
      if (!isLeft || list?.folder !== folder || !list.isOnDisk) {
        return yield* fail("not_found", `mt3 has no old notes in ${folder}.`);
      }
      yield* holdStill(folder, ONLY_TO_READ);
      if (book.place.kind === "git") {
        yield* git.stop(book, folder).pipe(Effect.ignore({ log: true }));
      }
      // In sight until they are gone, and the folder stays held: an agent may still know it.
      const aside = yield* folderBeside(folder, "old");
      yield* changeState((now) => ({ ...now, old: [...now.old, { bookId, folder: aside }] }));
      yield* putAside(folder, aside);
      yield* removeBeside(aside);
      // Copies from before a change of their storage, which the list of them no longer shows.
      const beads = path.join(folder, ".beads");
      yield* fs.readDirectory(beads).pipe(
        Effect.flatMap((names) =>
          Effect.forEach(
            names.filter((name) => COPY_NAME.test(name)),
            (name) => fs.remove(path.join(beads, name), { recursive: true }),
          ),
        ),
        Effect.mapError(() => fail("failed", `${folder} could not be deleted.`)),
      );
      yield* changeState((now) => ({
        ...now,
        seen: withoutKey(now.seen, bookId),
        given: withoutKey(now.given, bookId),
        old: now.old.filter((one) => one.folder !== aside),
      }));
      yield* books.keepFolder(bookId, null);
    },
    (effect, { bookId }) =>
      effect.pipe(
        books.alone(bookId),
        Effect.provideContext(files),
        Effect.ensuring(books.changed),
      ),
  );

  /** Moves that this server was stopped in. */
  const recover = Effect.gen(function* () {
    for (const [id, pending] of Object.entries((yield* readState).moves)) {
      // An app may have noted the new place while this server was off, and says so soon.
      yield* pending.stage === "done" ? settleLater(id, pending) : takeBack(id, pending);
    }
  }).pipe(Effect.ignore({ log: true }));

  // Before anything is asked of a book.
  yield* recover;
  // Another machine may take long to answer, and nothing here waits for it.
  yield* settleOwed.pipe(
    Effect.ignore({ log: true }),
    Effect.andThen(Queue.take(askAgain)),
    Effect.andThen(Effect.sleep(ASK_AGAIN_AFTER)),
    Effect.forever,
    Effect.forkScoped,
  );
  const changes = yield* books.changes;
  yield* Stream.concat(Stream.make(undefined), changes).pipe(
    Stream.runForEach(() => followAll),
    Effect.forkScoped,
  );

  return BeadsMove.of({ move, goneNotes, give, old, deleteOld, isLeftOver, makeRoom });
});

export const layer = Layer.effect(BeadsMove, make);
