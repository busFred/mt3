/** The program `bd` itself: which version is here, newer ones, and what they change about a book. */
import {
  type BeadsBookId,
  type BeadsChangeStorageInput,
  type BeadsDeleteOldInput,
  BeadsError,
  type BeadsInstallInput,
  type BeadsOldNotes,
  type BeadsVersions,
  type BeadsVersionsInput,
} from "@t3tools/contracts/beads";
import { type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  archiveName,
  askProgram,
  fetchRelease,
  isStable,
  newestRelease,
  orSay,
  replaceProgram,
  storageOfRelease,
  whyNotReplaced,
} from "./bdRelease.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import type { NoteList } from "./noteLists.ts";
import { COPY_NAME, type Report } from "./parts.ts";

export class BeadsUpdates extends Context.Service<
  BeadsUpdates,
  {
    /**
     * `newest` is the newest one mt3 can put on this machine: the one that is there, when another
     * installer owns it. `install` then says what to run instead.
     */
    readonly versions: (input: BeadsVersionsInput) => Effect.Effect<BeadsVersions, BeadsError>;
    /**
     * Puts it at `BdCli.ownPath`, or in place of the user's own. Fails while a turn runs: whoever
     * asked waits and can give up. Books in a repository are sent and fetched first, if the new
     * version stores them in another way.
     */
    readonly install: (input: BeadsInstallInput, report: Report) => Effect.Effect<void, BeadsError>;
    /**
     * Once for each book, by one machine. There is no way back. Another machine that is asked
     * afterwards fetches the changed notes of a book in a repository.
     */
    readonly changeStorage: (
      book: BookRecord,
      input: Omit<BeadsChangeStorageInput, "bookId">,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    readonly setCounts: (sends: boolean) => Effect.Effect<void, BeadsError>;
    /** What the user had kept from before a change of storage. */
    readonly copies: Effect.Effect<ReadonlyArray<BeadsOldNotes>, BeadsError>;
    readonly deleteCopy: (input: BeadsDeleteOldInput) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsUpdates") {}

/** As often as for a new Codex, and only while someone looks at the page. */
const LOOK_EVERY = Duration.toMillis("1 hour");
const CHANGE_TIMEOUT = Duration.minutes(30);
const FETCH_TIMEOUT = Duration.minutes(10);

const Setting = Schema.Struct({ value: Schema.String });
const Stored = Schema.NonEmptyArray(Schema.Struct({ version: Schema.NullOr(Schema.Number) }));
/** bd's own words on a list of an older version, also when it only reads. */
const OLDER = /database is at v(\d+), binary expects v\d+/;
/** How bd ends a refusal when only its user's consent is missing, and nothing else is wrong. */
const ONLY_ASKS = "BD_ALLOW_MIGRATE=1 bd";
/** How it ends one when another machine changed the notes and this one never sent its own. */
const HAS_UNSENT = "Without the older release";

/** What bd needs of a list to open it. A copy has no key and nothing bd makes again by itself. */
const COPIED = ["embeddeddolt", "metadata.json", "config.yaml"];
/** Whether a folder is such a copy, and not what a move left behind. */
export const isCopy = (folder: string) => COPY_NAME.test(folder.split(/[\\/]/).at(-1) ?? "");
const LEFT_OVER = /^\.new-/;

const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });

interface BookList {
  readonly book: BookRecord;
  readonly list: NoteList;
}

export const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const git = yield* BeadsGit.BeadsGit;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  const outside = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | HttpClient.HttpClient | ProcessRunner.ProcessRunner
  >();
  const ownFolder = path.dirname(bd.ownPath);
  const installing = yield* Semaphore.make(1);
  const looking = yield* Semaphore.make(1);
  let heard: { readonly version: string; readonly storage: number | null } | null = null;
  let lookedAt: number | null = null;
  const storages = new Map<string, number | null>();

  // A stop in the middle of a download leaves one behind.
  yield* fs.readDirectory(ownFolder).pipe(
    Effect.flatMap((names) =>
      Effect.forEach(
        names.filter((name) => LEFT_OVER.test(name)),
        (name) => fs.remove(path.join(ownFolder, name), { recursive: true, force: true }),
      ),
    ),
    Effect.ignore,
  );

  /** The storage a program makes; null before 1.4, which does not say. */
  const storageOf = Effect.fnUntraced(function* (program: { path: string; version: string }) {
    const known = `${program.path}\0${program.version}`;
    const before = storages.get(known);
    if (before !== undefined) return before;
    const answer = yield* askProgram(program.path).pipe(Effect.provideContext(outside));
    if (answer === null) return null;
    storages.set(known, answer.storage);
    return answer.storage;
  });

  const look = Effect.fn("BeadsUpdates.look")(
    function* (isAsked: boolean) {
      const now = yield* Clock.currentTimeMillis;
      if (!isAsked) {
        const wants = yield* settings.getSettings.pipe(
          Effect.map(({ beadsLookForUpdates }) => beadsLookForUpdates),
          Effect.orElseSucceed(() => false),
        );
        if (!wants || (lookedAt !== null && now - lookedAt < LOOK_EVERY)) return;
      }
      // One that failed counts too, or a machine without a network would ask each time.
      lookedAt = now;
      const version = yield* newestRelease();
      const storage =
        heard?.version === version && heard.storage !== null
          ? heard.storage
          : yield* storageOfRelease(version);
      heard = { version, storage };
    },
    looking.withPermits(1),
    Effect.provideContext(outside),
  );

  const runningTurns = projections.getShellSnapshot({ activityCandidatesOnly: true }).pipe(
    Effect.map(
      ({ threads, archivedThreads }) =>
        // One that waits for a person runs no bd, and may wait for days.
        [...threads, ...archivedThreads].filter(
          ({ activityRunStatus }) => (activityRunStatus ?? "waiting") !== "waiting",
        ).length,
    ),
    Effect.mapError(() => fail("This machine does not say whether sessions are running.")),
  );

  const listOfBook = Effect.fnUntraced(function* (book: BookRecord) {
    const { list } = yield* books.here(book);
    return list !== null && (yield* books.isOfPlace(book, list)) ? list : null;
  });

  const listsHere = Effect.gen(function* () {
    const machineId = yield* books.machineId;
    const all = (yield* books.all).filter((book) => takesPart(book, machineId));
    const found = yield* Effect.forEach(
      all,
      (book): Effect.Effect<ReadonlyArray<BookList>, BeadsError> =>
        Effect.map(listOfBook(book), (list) => (list === null ? [] : [{ book, list }])),
      { concurrency: 4 },
    );
    return found.flat();
  });

  /** The storage of a list, when the program here refuses it until it is changed; else null. */
  const olderStorage = Effect.fn("BeadsUpdates.olderStorage")(function* ({
    folder,
    isOnDisk,
  }: NoteList) {
    const program = yield* bd.find;
    const latest = program === null ? null : yield* storageOf(program);
    const refused = (error: BeadsError) => {
      const version = OLDER.exec(error.message)?.[1];
      return version === undefined ? null : Number(version);
    };
    if (isOnDisk) {
      return yield* bd.read({ folder, args: ["status"] }, Schema.Unknown).pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(refused(error))),
      );
    }
    // On a server bd goes on reading an older list, and refuses only to write.
    const query = "SELECT MAX(version) AS version FROM schema_migrations";
    return yield* bd.read({ folder, args: ["sql", query] }, Stored).pipe(
      Effect.map(([{ version }]) =>
        version !== null && latest !== null && version < latest ? version : null,
      ),
      Effect.catch((error) => Effect.succeed(refused(error))),
    );
  });

  const bytesOf = Effect.fnUntraced(function* (folder: string, names: ReadonlyArray<string>) {
    const sizes = yield* Effect.forEach(
      names,
      (name) =>
        fs.stat(path.join(folder, name)).pipe(
          Effect.flatMap((info) =>
            info.type === "Directory"
              ? fs.readDirectory(path.join(folder, name), { recursive: true }).pipe(
                  Effect.flatMap((inside) =>
                    Effect.forEach(
                      inside,
                      (file) =>
                        fs.stat(path.join(folder, name, file)).pipe(
                          Effect.map(({ type, size }) => (type === "File" ? Number(size) : 0)),
                          Effect.orElseSucceed(() => 0),
                        ),
                      { concurrency: 16 },
                    ),
                  ),
                  Effect.map((all) => all.reduce((sum, size) => sum + size, 0)),
                )
              : Effect.succeed(Number(info.size)),
          ),
          Effect.orElseSucceed(() => 0),
        ),
      { concurrency: 2 },
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  });

  /** Beside the notes, where Git does not see it and whoever deletes them finds it. */
  const keepCopy = Effect.fn("BeadsUpdates.keepCopy")(function* (folder: string, storage: number) {
    const from = path.join(folder, ".beads");
    // The one of an earlier try is from before anything was changed, and may be the only such.
    const names = new Set(yield* fs.readDirectory(from));
    let name = `before-v${storage}`;
    for (let count = 2; names.has(name); count += 1) name = `before-v${storage}-${count}`;
    const to = path.join(from, name);
    const part = `${to}.part`;
    yield* Effect.gen(function* () {
      yield* fs.remove(part, { recursive: true, force: true });
      yield* fs.makeDirectory(part, { mode: 0o700 });
      for (const name of COPIED) {
        const source = path.join(from, name);
        if (yield* fs.exists(source)) yield* fs.copy(source, path.join(part, name));
      }
      if ((yield* bytesOf(from, COPIED)) !== (yield* bytesOf(part, COPIED))) {
        return yield* fail("The copy has not the same size as the notes. Nothing was changed.");
      }
      yield* fs.rename(part, to);
    }).pipe(Effect.ensuring(fs.remove(part, { recursive: true, force: true }).pipe(Effect.ignore)));
  }, orSay("The notes could not be copied. Is the disk full? Nothing was changed."));

  const versions: BeadsUpdates["Service"]["versions"] = Effect.fn("BeadsUpdates.versions")(
    function* ({ look: isAsked }) {
      yield* isAsked ? look(true) : look(false).pipe(Effect.ignore);
      const program = yield* bd.find;
      const lists = yield* listsHere;
      const older =
        program === null
          ? []
          : yield* Effect.forEach(
              lists,
              ({ book, list }): Effect.Effect<ReadonlyArray<BeadsBookId>> =>
                Effect.map(olderStorage(list), (storage) => (storage === null ? [] : [book.id])),
              { concurrency: 4 },
            );
      const sizes = yield* Effect.forEach(lists, ({ list }) =>
        list.isOnDisk ? bytesOf(path.join(list.folder, ".beads"), COPIED) : Effect.succeed(0),
      );
      return {
        newest: yield* newestFor(program),
        toChange: older.flat(),
        runningTurns: yield* runningTurns,
        copyBytes: sizes.reduce((sum, size) => sum + size, 0),
        sendsCounts:
          program !== null &&
          (yield* bd
            .read({ folder: config.baseDir, args: ["config", "get", "metrics.disabled"] }, Setting)
            .pipe(
              Effect.map(({ value }) => value !== "true"),
              Effect.orElseSucceed(() => false),
            )),
      };
    },
  );

  const whyNot = Effect.fnUntraced(function* (
    program: Effect.Success<BdCli.BdCli["Service"]["find"]>,
  ) {
    if (archiveName("0.0.0", platform, arch) === null) {
      return "There are no releases of bd for this kind of machine.";
    }
    return program === null || program.isOurs
      ? null
      : yield* whyNotReplaced(program.path).pipe(Effect.provideContext(outside));
  });

  const newestFor = Effect.fnUntraced(function* (
    program: Effect.Success<BdCli.BdCli["Service"]["find"]>,
  ) {
    if (heard === null) return null;
    const { version, storage } = heard;
    if (program === null) {
      return (yield* whyNot(program)) === null ? { version, changesStorage: false } : null;
    }
    if (compareSemverVersions(version, program.version) <= 0) {
      return { version, changesStorage: false };
    }
    if ((yield* whyNot(program)) !== null) {
      return { version: program.version, changesStorage: false };
    }
    const now = yield* storageOf(program);
    // Not known is taken for a change: then all machines are updated together.
    return { version, changesStorage: storage === null || now === null || storage > now };
  });

  /**
   * After the change only bd's older version can still bring together what this machine never sent,
   * so that one does it now. Once it has fetched changed notes, it refuses them itself.
   */
  const sendBefore = Effect.fn("BeadsUpdates.sendBefore")(function* (report: Report) {
    for (const { book, list } of yield* listsHere) {
      if (book.place.kind !== "git") continue;
      const opens = Effect.isSuccess(bd.counts(list.folder));
      yield* Effect.gen(function* () {
        if (!(yield* opens)) return;
        const { conflicts } = yield* git
          .sync(book, list.folder, report)
          .pipe(
            Effect.catch((error) =>
              Effect.flatMap(opens, (stillOpens) =>
                stillOpens
                  ? fail(
                      `The notes of ${book.owner.name} have to be sent before the update: ${error.message}`,
                      error.failure,
                    )
                  : Effect.succeed({ conflicts: 0 }),
              ),
            ),
          );
        if (conflicts > 0) {
          return yield* fail(
            `Two machines changed the same notes of ${book.owner.name}. Choose there first, then update.`,
          );
        }
      }).pipe(books.alone(book.id));
    }
  });

  const install: BeadsUpdates["Service"]["install"] = Effect.fn("BeadsUpdates.install")(
    function* ({ version }, report) {
      yield* report("checking");
      if (!isStable(version)) return yield* fail(`${version} is not a finished release of bd.`);
      const program = yield* bd.find;
      if (program !== null && compareSemverVersions(version, program.version) <= 0) return;
      const reason = yield* whyNot(program);
      if (reason !== null) return yield* fail(reason);
      if ((yield* runningTurns) > 0) {
        return yield* fail("Sessions are working on this machine. bd is updated when they end.");
      }
      yield* report("downloading");
      yield* Effect.gen(function* () {
        const folder = yield* fs.makeDirectory(ownFolder, { recursive: true }).pipe(
          Effect.andThen(fs.makeTempDirectoryScoped({ directory: ownFolder, prefix: ".new-" })),
          Effect.mapError(() => fail(`mt3 could not write to ${ownFolder}.`)),
        );
        const ready = yield* fetchRelease(version, folder);
        if (program !== null) {
          const now = yield* storageOf(program);
          if (now === null || ready.storage === null || ready.storage > now) {
            yield* sendBefore(report);
          }
        }
        yield* report("installing");
        const target = program === null || program.isOurs ? bd.ownPath : program.path;
        yield* replaceProgram(ready.program, target, version);
      }).pipe(Effect.scoped, Effect.provideContext(outside));
    },
    installing.withPermits(1),
    Effect.ensuring(books.changed),
  );

  /** Brings the notes of a repository here. Changed ones come as they are, and need no change. */
  const fetchNotes = Effect.fn("BeadsUpdates.fetchNotes")(function* (
    book: BookRecord,
    folder: string,
  ) {
    yield* git.fetch(book);
    // Not from another remote by name: bd checks the change against its own one, as it saw that last.
    yield* bd.write({ folder, args: ["dolt", "pull"], timeout: FETCH_TIMEOUT }).pipe(
      Effect.catch((error) => {
        if (error.message.includes(ONLY_ASKS)) return Effect.void;
        return error.message.includes(HAS_UNSENT)
          ? fail(
              "Another machine changed how these notes are stored, and this one has some that were never sent. Put the older bd back here, send them, and update again.",
            )
          : Effect.fail(error);
      }),
    );
  });

  const changeStorage: BeadsUpdates["Service"]["changeStorage"] = Effect.fn(
    "BeadsUpdates.changeStorage",
  )(function* (book, { copy }, report) {
    yield* report("checking");
    const list = yield* listOfBook(book);
    if (list === null)
      return yield* fail("These notes are not set up on this machine.", "not_found");
    const { folder } = list;
    const isGit = book.place.kind === "git";
    const before = yield* olderStorage(list);
    if (before !== null) {
      if (copy) {
        if (!list.isOnDisk) {
          return yield* fail("mt3 makes no copy of notes on a server here. Nothing was changed.");
        }
        yield* report("copying");
        yield* keepCopy(folder, before);
      }
      if (isGit) {
        yield* report("fetching");
        yield* fetchNotes(book, folder);
      }
      if ((yield* olderStorage(list)) !== null) {
        yield* report("changing");
        // Without `--force`, so bd itself refuses what would make two histories.
        yield* bd.write({ folder, args: ["migrate", "schema"], timeout: CHANGE_TIMEOUT });
      }
      yield* report("checking");
      if ((yield* olderStorage(list)) !== null) {
        return yield* fail("bd did not finish changing these notes. Try again.");
      }
    }
    yield* bd.counts(folder);
    // Also when nothing was left to change: the last time may have ended before they were sent.
    if (isGit) yield* git.sync(book, folder, report);
  });

  const copies = Effect.gen(function* () {
    const lists = (yield* listsHere).filter(({ list }) => list.isOnDisk);
    const found = yield* Effect.forEach(lists, ({ book, list }) => {
      const notes = path.join(list.folder, ".beads");
      return fs.readDirectory(notes).pipe(
        Effect.orElseSucceed(() => []),
        Effect.flatMap((names) =>
          Effect.forEach(
            names.filter((name) => COPY_NAME.test(name)),
            (name) =>
              Effect.map(bytesOf(notes, [name]), (bytes): BeadsOldNotes => ({
                bookId: book.id,
                folder: path.join(notes, name),
                bytes,
              })),
          ),
        ),
      );
    });
    return found.flat();
  }).pipe(Effect.withSpan("BeadsUpdates.copies"));

  return BeadsUpdates.of({
    versions,
    install,
    changeStorage,
    setCounts: Effect.fn("BeadsUpdates.setCounts")(function* (sends) {
      yield* bd.write({ folder: config.baseDir, args: ["metrics", sends ? "on" : "off"] });
    }),
    copies,
    deleteCopy: Effect.fn("BeadsUpdates.deleteCopy")(function* ({ bookId, folder }) {
      const copy = (yield* copies).find((one) => one.bookId === bookId && one.folder === folder);
      if (copy === undefined) return yield* fail("This copy is not there any more.", "not_found");
      yield* fs
        .remove(copy.folder, { recursive: true })
        .pipe(Effect.mapError(() => fail(`${folder} could not be deleted.`)));
      yield* books.changed;
    }),
  });
});

export const layer = Layer.effect(BeadsUpdates, make).pipe(Layer.provide(FetchHttpClient.layer));
