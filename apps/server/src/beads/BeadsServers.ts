/** Dolt servers that hold books: one mt3 runs here, or one it only connects to. */
import {
  type BeadsAddServerInput,
  type BeadsBook,
  type BeadsBookId,
  type BeadsBookMade,
  type BeadsChangeServerInput,
  BeadsError,
  type BeadsKeyGiven,
  type BeadsNewPlace,
  type BeadsRunServerInput,
  type BeadsServerId,
  type BeadsServerMade,
  type BeadsServerState,
  type BeadsSetUpInput,
  type BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import { type EnvironmentId, PortSchema } from "@t3tools/contracts/baseSchemas";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { beadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { beadsBookId, type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import { pinToken } from "@t3tools/shared/workspaces";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import { LoopbackHost } from "../peer/PeerLinks.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsKeeper from "./BeadsKeeper.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsSecrets from "./BeadsSecrets.ts";
import { readLogin, writeKey } from "./bookKeys.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";
import { Connected, connectedPath, isAt, readConnected } from "./connectedServers.ts";
import { dropConnection, inPlace, isWaiting } from "./listSwap.ts";
import { type NoteList, readList } from "./noteLists.ts";
import type { Report } from "./parts.ts";
import { makeServerFolders } from "./serverFolders.ts";

type ServerPlace = Extract<BeadsNewPlace, { kind: "server" }>;

export class BeadsServers extends Context.Service<
  BeadsServers,
  {
    /**
     * Asked of the server's keeper, with null for `folder` when it has no folder of the owner. A folder
     * that has notes already can be on any machine: they go to the server with their history, and the
     * folder is connected to them. Nobody is told then, so `settled` has to say where it is at the end.
     */
    readonly setUp: (
      input: Omit<BeadsSetUpInput, "place"> & {
        readonly place: ServerPlace;
        readonly folder: string | null;
      },
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly takeOver: (
      input: Pick<BeadsTakeOverInput, "owner"> & { readonly list: NoteList },
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    /** Fails for a server that answers only on another machine. */
    readonly checkReach: (serverId: BeadsServerId) => Effect.Effect<void, BeadsError>;
    /** Points `folder` at a book on a server, once this machine has its key. */
    readonly connect: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    /** This machine forgets the key. The notes stay on the server. */
    readonly stop: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
    /** The same for a connection that a move put aside. */
    readonly forgetKey: (book: BeadsBook, old: string) => Effect.Effect<void, BeadsError>;

    /* A move, whose name `move` is. Each works from every machine. */

    /** No machine writes to the book on its server afterwards, until it is let go again. */
    readonly hold: (book: BeadsBook, move: string) => Effect.Effect<void, BeadsError>;
    readonly keepHolding: (book: BeadsBook, move: string) => Effect.Effect<void, BeadsError>;
    /** With `isMoved` the notes on the server are only to read for good. */
    readonly letGo: (
      book: BeadsBook,
      move: string,
      isMoved: boolean,
    ) => Effect.Effect<void, BeadsError>;
    /** The held notes as a backup of `bd` in a folder that is not there yet. */
    readonly copyOut: (
      book: BeadsBook,
      move: string,
      folder: string,
    ) => Effect.Effect<void, BeadsError>;
    /** The folder that `setUp` connected has its place now. */
    readonly settled: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
    /** Deletes what `setUp` made of a folder's notes. Never anything that an entry names. */
    readonly takeBack: (book: BeadsBook, move: string) => Effect.Effect<void, BeadsError>;
    readonly run: (
      input: BeadsRunServerInput,
      report: Report,
    ) => Effect.Effect<BeadsServerMade, BeadsError>;
    readonly add: (input: BeadsAddServerInput) => Effect.Effect<BeadsServerMade, BeadsError>;
    readonly change: (input: BeadsChangeServerInput) => Effect.Effect<BeadsServerMade, BeadsError>;
    /** Stops it, or forgets it. No notes are deleted. */
    readonly remove: (serverId: BeadsServerId) => Effect.Effect<void, BeadsError>;
    readonly state: (serverId: BeadsServerId) => Effect.Effect<BeadsServerState, BeadsError>;
    readonly replaceKey: (book: BookRecord) => Effect.Effect<BeadsKeyGiven, BeadsError>;
    readonly giveKey: (book: BookRecord, to: EnvironmentId) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsServers") {}

const encodeConnected = Schema.encodeEffect(Connected);

const Shown = Schema.Struct({
  host: Schema.String,
  port: PortSchema,
  user: Schema.String,
  connection_ok: Schema.Boolean,
});
const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });
const FOLLOW_AGAIN = Duration.minutes(10);
/** So long nothing is tried again that did not work, whatever changes meanwhile. */
const PAUSE = Duration.minutes(1);

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const keys = yield* BeadsKeys.BeadsKeys;
  const keeping = yield* BeadsKeeper.BeadsKeeper;
  const { ownId, isOwn, servers, serverOf, adminOf } = keeping;
  const secrets = yield* BeadsSecrets.BeadsSecrets;
  const dolt = yield* Dolt.Dolt;
  const own = yield* DoltServer.DoltServer;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const savedPath = connectedPath(path, config.stateDir);
  const writing = yield* Semaphore.make(1);
  const isLoopback = yield* LoopbackHost;
  const { settingsOf, pointAt, connectFolder, canBeDropped } = yield* makeServerFolders;

  /** The same from every machine, except for one that each would call by the same name. */
  const idOf = Effect.fnUntraced(function* (host: string, port: number) {
    const at = `${host.toLowerCase()}:${port}`;
    return pinToken(isLoopback(host) ? `${yield* books.machineId}/${at}` : at);
  });
  const settingsUnread = () => fail("The settings of this machine could not be read.");
  const connectedHere = readConnected(savedPath).pipe(
    Effect.provideContext(files),
    Effect.orElseSucceed((): Connected => ({})),
  );
  const keepConnected = Effect.fnUntraced(
    function* (bookId: string, to: Connected[string] | null) {
      // Fails when it cannot be read: the keys of all others would lie here for ever.
      const { [bookId]: _before, ...others } = yield* readConnected(savedPath);
      const contents = yield* encodeConnected(to === null ? others : { ...others, [bookId]: to });
      yield* writeFileStringAtomically({ filePath: savedPath, contents });
    },
    Effect.provideContext(files),
    Effect.mapError(() => fail("What is connected here could not be saved.")),
    writing.withPermits(1),
  );

  /** When the user stopped these notes, or null. Without any entry too: the settings may be lost. */
  const stoppedAt = Effect.fnUntraced(function* (bookId: BeadsBookId) {
    const { everywhere } = yield* settings.getSettings.pipe(Effect.mapError(settingsUnread));
    const entry = everywhere[beadsEntryKey({ bookId, fact: "book" })];
    return entry !== undefined && entry.value === undefined ? entry.setAt : null;
  });

  const noteConnected = Effect.fnUntraced(function* (
    book: BeadsBook,
    serverId: BeadsServerId,
    folder: string,
  ) {
    const { host, port } = yield* serverOf(serverId);
    const { database } = book;
    const bookId = beadsBookId(book.owner);
    const stopped = yield* stoppedAt(bookId);
    yield* keepConnected(bookId, {
      folder,
      serverId,
      database,
      host,
      port,
      ...(stopped === null ? {} : { stoppedBefore: stopped }),
    });
  });
  const connectBook = Effect.fnUntraced(function* (
    book: BeadsBook,
    serverId: BeadsServerId,
    login: BeadsSecrets.Login,
    folder: string,
  ) {
    const server = yield* serverOf(serverId);
    yield* inPlace(folder, (at) => connectFolder(book, server, login, at)).pipe(
      Effect.provideContext(files),
    );
    yield* noteConnected(book, serverId, folder);
  });

  /* Moves. */

  const onServer = Effect.fnUntraced(function* (book: BeadsBook, move: string) {
    const { place, database, owner } = book;
    if (place.kind !== "server") return yield* fail("These notes are on no server.");
    return { bookId: beadsBookId(owner), serverId: place.serverId, database, move };
  });

  /** Brings the notes of a folder to the server with their history, and connects the folder to them. */
  const bringList = Effect.fn("BeadsServers.bringList")(function* (
    book: BeadsBook,
    folder: string,
    move: string,
    report: Report,
  ) {
    const at = yield* onServer(book, move);
    const sent = path.join(folder, "sent");
    const copy = path.join(sent, "copy");
    yield* report("copying");
    const backup = (...args: ReadonlyArray<string>) =>
      bd.write({ folder, args: ["backup", ...args], timeout: "10 minutes" });
    yield* backup("init", copy);
    yield* backup("sync").pipe(Effect.ensuring(Effect.ignore(backup("remove"), { log: true })));
    yield* report("sending");
    const login = yield* keeping.bringIn({ ...at, prefix: book.prefix }, copy);
    yield* report("connecting");
    yield* Effect.gen(function* () {
      yield* fs
        .rename(path.join(folder, ".beads"), path.join(sent, ".beads"))
        .pipe(Effect.mapError(() => fail("The copied notes could not be put aside.")));
      yield* connectFolder(book, yield* serverOf(at.serverId), login, folder);
    }).pipe(Effect.onError(() => Effect.ignore(keeping.takeBack(at), { log: true })));
  });

  const setUp: BeadsServers["Service"]["setUp"] = Effect.fn("BeadsServers.setUp")(function* (
    { owner, database, prefix, place, folder },
    report,
  ) {
    const { serverId } = place;
    const bookId = beadsBookId(owner);
    const book: BeadsBook = { owner, database, prefix, place: { kind: "server", serverId } };
    const list =
      folder === null ? null : yield* readList(folder).pipe(Effect.provideContext(files));
    if (folder !== null && list?.isOnDisk) {
      const move = pinToken(`${yield* books.machineId}/${folder}`);
      yield* bringList(book, folder, move, report);
      return { book };
    }
    yield* report("checking");
    yield* serverOf(serverId);
    const connectHere = Effect.fnUntraced(function* (login: BeadsSecrets.Login) {
      if (folder === null) return;
      yield* report("connecting");
      yield* connectBook(book, serverId, login, folder);
      yield* books.keepFolder(bookId, folder);
    });
    const keeper = keys.keeperFolder(serverId, database);
    const before = yield* fs
      .readFileString(path.join(keeper, "book"))
      .pipe(Effect.orElseSucceed(() => null));
    const login = yield* readLogin(keeper).pipe(Effect.provideContext(files));
    if (before === bookId && login !== null && (yield* keeping.isThere({ serverId, database }))) {
      // The user stopped these notes once. They are still there, and are theirs.
      yield* connectHere(login);
      return { book };
    }
    yield* report("making");
    const at = { bookId, serverId, database };
    const made = yield* keeping.make(at, prefix);
    // It was made a moment ago by this very call, so it holds no note.
    yield* connectHere(made).pipe(Effect.onError(() => Effect.ignore(keeping.discard(at))));
    return { book };
  });

  const takeOver: BeadsServers["Service"]["takeOver"] = Effect.fn("BeadsServers.takeOver")(
    function* ({ owner, list: { folder, database } }) {
      const shown = yield* bd.read({ folder, args: ["dolt", "show"] }, Shown);
      if (!shown.connection_ok) {
        return yield* fail(
          `The server of these notes, ${shown.host}:${shown.port}, does not answer.`,
          "unreachable",
        );
      }
      const prefix = (yield* settingsOf(folder)).issue_prefix;
      if (prefix === undefined || database === null) {
        return yield* fail(`bd does not say what the notes in ${folder} are called.`);
      }
      yield* bd.counts(folder);
      const { host, port } = shown;
      const keeper = yield* books.machineId;
      const known = [...(yield* servers)].find(
        ([, server]) =>
          server.host.toLowerCase() === host.toLowerCase() &&
          server.port === port &&
          (!isLoopback(host) || server.keeper === keeper),
      );
      const id = known?.[0] ?? (yield* idOf(host, port));
      const book: BeadsBook = { owner, database, prefix, place: { kind: "server", serverId: id } };
      return known === undefined
        ? { book, server: { id, server: { name: host, host, port, keeper, isRunHere: false } } }
        : { book };
    },
  );

  /** From what this machine keeps as the server's keeper, else from another of the user's machines. */
  const newLogin = Effect.fnUntraced(function* (book: BookRecord, serverId: BeadsServerId) {
    const kept = yield* readLogin(keys.keeperFolder(serverId, book.database)).pipe(
      Effect.provideContext(files),
    );
    return kept ?? (yield* keys.fetch(book));
  });

  const checkReach: BeadsServers["Service"]["checkReach"] = Effect.fn("BeadsServers.checkReach")(
    function* (serverId) {
      const { host, keeper, name } = yield* serverOf(serverId);
      if (!isLoopback(host) || keeper === (yield* books.machineId)) return;
      return yield* fail(
        `The server ${name} answers only on its own machine. Change who can reach it on its page.`,
        "unreachable",
      );
    },
  );

  const connect: BeadsServers["Service"]["connect"] = Effect.fn("BeadsServers.connect")(
    function* (book, folder, report) {
      if (book.place.kind !== "server") return yield* fail("These notes are on no server.");
      const { serverId } = book.place;
      yield* checkReach(serverId);
      yield* report("checking");
      // Before another machine is asked for a key that could not be used.
      if ((yield* readList(folder).pipe(Effect.provideContext(files))) !== null) {
        return yield* fail(
          `There are other notes in ${folder} already. They were left as they are: move or stop them first.`,
          "exists",
        );
      }
      yield* report("connecting");
      const attempt = Effect.flatMap(newLogin(book, serverId), (login) =>
        connectBook(book, serverId, login, folder),
      );
      yield* attempt.pipe(
        // One that was sent some time ago can be an older one by now.
        Effect.catchIf(
          (error) => error.message.includes("Access denied"),
          () => attempt,
        ),
      );
    },
  );

  /** The user may have connected a folder to something else since. */
  const isOurs = Effect.fnUntraced(function* (one: Connected[string], list: NoteList) {
    if (list.database !== one.database) return false;
    const now = (yield* servers).get(one.serverId);
    return (
      (yield* isAt(list.folder, one)) || (now !== undefined && (yield* isAt(list.folder, now)))
    );
  });
  const disconnect = Effect.fn("BeadsServers.disconnect")(
    function* (bookId: BeadsBookId, folder: string) {
      // What the user connected by hand stays as it is, with their own key.
      const connected = (yield* connectedHere)[bookId];
      const list = yield* readList(folder).pipe(Effect.provideContext(files));
      if (connected === undefined) return;
      if (yield* isWaiting(folder)) {
        // Goes on where a stop broke it off.
        yield* dropConnection(folder);
        return yield* keepConnected(bookId, null);
      }
      if (list === null || list.isOnDisk) return yield* keepConnected(bookId, null);
      if (!(yield* isOurs(connected, list))) return;
      // `.beads` stays, or an agent that still knows the folder would write into the notes above it.
      if (yield* canBeDropped(folder)) yield* dropConnection(folder);
      else yield* writeKey(folder, null);
      yield* keepConnected(bookId, null);
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The key could not be removed from this machine."),
    ),
  );
  const stop: BeadsServers["Service"]["stop"] = (book, folder) =>
    disconnect(beadsBookId(book.owner), folder);

  const forgetKey: BeadsServers["Service"]["forgetKey"] = Effect.fn("BeadsServers.forgetKey")(
    function* ({ owner }, old) {
      const bookId = beadsBookId(owner);
      if ((yield* connectedHere)[bookId] === undefined) return;
      const list = yield* readList(old);
      if (list !== null && !list.isOnDisk) yield* writeKey(old, null);
      yield* keepConnected(bookId, null);
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The key could not be removed from this machine."),
    ),
  );

  /** For a machine that was taken out, also while it was off: the key would stay here otherwise. */
  const letGo = Effect.fn("BeadsServers.letGo")(function* (bookId: BeadsBookId) {
    const connected = (yield* connectedHere)[bookId];
    if (connected === undefined) return;
    const book = (yield* books.all).find(({ id }) => id === bookId);
    const stopped = book === undefined ? yield* stoppedAt(bookId) : null;
    const isOut =
      book === undefined
        ? stopped !== null && stopped !== connected.stoppedBefore
        : !takesPart(book, yield* books.machineId);
    if (!isOut) return;
    yield* disconnect(bookId, connected.folder);
    yield* books.keepFolder(bookId, null);
    yield* books.changed;
  });

  /** A server got another address, or a book another server: the folders here go with it. */
  const follow = Effect.fn("BeadsServers.follow")(function* (book: BookRecord) {
    if (book.place.kind !== "server") return;
    const { serverId } = book.place;
    const before = (yield* connectedHere)[book.id];
    const server = (yield* servers).get(serverId);
    if (before === undefined || server === undefined) return;
    const { folder } = before;
    const { database } = book;
    const { host, port } = server;
    const isSame = before.serverId === serverId && before.database === database;
    if (isSame && before.host === host && before.port === port) return;
    if (isSame) {
      yield* pointAt(folder, server);
      yield* keepConnected(book.id, { ...before, host, port });
    } else {
      const login = yield* newLogin(book, serverId);
      const list = yield* readList(folder);
      if (list !== null && !((yield* isOurs(before, list)) && (yield* canBeDropped(folder))))
        return;
      // First, so that no `bd` goes on with the old server. Without `.beads` there is nothing to drop.
      if (list !== null || (yield* isWaiting(folder))) yield* dropConnection(folder);
      yield* connectBook(book, serverId, login, folder);
    }
    yield* books.changed;
  }, Effect.provideContext(files));
  /** Each try can itself have the folders looked at again, as by a key that another machine sends. */
  const tried = new Map<string, { readonly to: string; readonly at: number }>();
  const followOnce = Effect.fnUntraced(function* (book: BookRecord) {
    const now = yield* Clock.currentTimeMillis;
    const to = canonicalizeJson([book.place, book.database]);
    const last = tried.get(book.id);
    if (last?.to === to && now - last.at < Duration.toMillis(PAUSE)) return;
    yield* follow(book).pipe(
      Effect.onError(() => Effect.sync(() => tried.set(book.id, { to, at: now }))),
    );
    tried.delete(book.id);
  });
  const followAll = Effect.gen(function* () {
    const all = yield* books.all;
    for (const bookId of Object.keys(yield* connectedHere)) {
      const book = all.find(({ id }) => id === bookId);
      yield* letGo(bookId).pipe(
        Effect.andThen(book === undefined ? Effect.void : followOnce(book)),
        books.alone(bookId),
        Effect.catchCause((cause) =>
          Effect.logWarning("Notes could not follow their server", { bookId, cause }),
        ),
      );
    }
  }).pipe(Effect.ignore);
  yield* forkParked(
    Effect.gen(function* () {
      const changes = yield* books.changes;
      yield* followAll;
      // Now and then too, for when the server was not to be reached at that moment.
      yield* Stream.merge(changes, Stream.tick(FOLLOW_AGAIN)).pipe(
        Stream.runForEach(() => followAll),
      );
    }).pipe(Effect.scoped),
  );

  const isUsed = Effect.fnUntraced(function* (serverId: BeadsServerId) {
    return (yield* books.all).filter(
      ({ place }) => place.kind === "server" && place.serverId === serverId,
    );
  });

  /** What a server holds. Only the keeper can look, with the main key. */
  const lookAt = Effect.fn("BeadsServers.lookAt")(function* (
    serverId: BeadsServerId,
    isHere: boolean,
  ) {
    const admin = yield* adminOf(serverId);
    const [versions, all, withNotes] = yield* dolt.ask(admin, [
      "SELECT dolt_version() AS version",
      "SHOW DATABASES",
      "SELECT table_schema AS name FROM information_schema.tables WHERE table_name = 'issues'",
    ]);
    const text = (value: unknown) => (typeof value === "string" ? [value] : []);
    const filled = new Set(withNotes?.flatMap((row) => text(row.name ?? row.NAME)));
    const names = (all ?? [])
      .flatMap(({ Database }) => text(Database))
      // On a server that others use too, only what looks like notes.
      .filter((name) => !DoltServer.isOfDolt(name) && (isHere || filled.has(name)));
    const counted = names.filter((name) => filled.has(name));
    const [counts] =
      counted.length === 0
        ? [[]]
        : yield* dolt.ask(admin, [
            counted
              .map(
                (name) =>
                  `SELECT ${Dolt.quoted(name)} AS name, COUNT(*) AS entries FROM ${Dolt.named(name)}.issues`,
              )
              .join(" UNION ALL "),
          ]);
    const used = yield* isUsed(serverId);
    return {
      version: text(versions?.[0]?.version)[0] ?? null,
      databases: yield* Effect.forEach(names, (name) =>
        Effect.map(isHere ? own.databaseBytes(name) : Effect.succeed(null), (bytes) => ({
          name,
          bookId: used.find(({ database }) => database === name)?.id ?? null,
          entries: Number(counts?.find((row) => row.name === name)?.entries ?? 0),
          bytes,
        })),
      ),
    };
  });

  return BeadsServers.of({
    setUp,
    takeOver,
    checkReach,
    connect,
    stop,
    forgetKey,
    hold: Effect.fn("BeadsServers.hold")(function* (book, move) {
      yield* keeping.hold(yield* onServer(book, move));
    }),
    keepHolding: Effect.fn("BeadsServers.keepHolding")(function* (book, move) {
      yield* keeping.keepHolding(yield* onServer(book, move));
    }),
    letGo: Effect.fn("BeadsServers.letGo")(function* (book, move, isMoved) {
      yield* keeping.letGo(yield* onServer(book, move), isMoved);
    }),
    copyOut: Effect.fn("BeadsServers.copyOut")(function* (book, move, folder) {
      yield* keeping.copyOut(yield* onServer(book, move), folder);
    }),
    takeBack: Effect.fn("BeadsServers.takeBack")(function* (book, move) {
      yield* keeping.takeBack(yield* onServer(book, move));
    }),
    settled: Effect.fn("BeadsServers.settled")(function* (book, folder) {
      if (book.place.kind === "server") yield* noteConnected(book, book.place.serverId, folder);
    }),
    run: Effect.fn("BeadsServers.run")(function* (input, report) {
      const { host } = yield* own.run(input, report);
      const keeper = yield* books.machineId;
      const { name, port } = input;
      return { id: yield* ownId, server: { name, host, port, keeper, isRunHere: true } };
    }),
    add: Effect.fn("BeadsServers.add")(function* ({ name, host, port, user, adminKey }) {
      const login: Dolt.DoltLogin = { host, port, user, key: adminKey };
      yield* dolt.ask(login, ["SELECT dolt_version()"]).pipe(
        Effect.catchIf(
          (error) => error.message.includes("dolt_version"),
          () => Effect.fail(fail(`${host}:${port} answers, but it is no Dolt server.`)),
        ),
      );
      yield* dolt
        .ask(login, ["SELECT COUNT(*) FROM mysql.user"])
        .pipe(
          Effect.mapError(() =>
            fail("This key may not make databases and keys. Use the main one."),
          ),
        );
      const id = yield* idOf(host, port);
      yield* secrets.set(BeadsKeeper.secretOf(id), { user, key: adminKey });
      const keeper = yield* books.machineId;
      return { id, server: { name, host, port, keeper, isRunHere: false } };
    }),
    change: Effect.fn("BeadsServers.change")(function* ({ serverId, ...input }) {
      if (yield* isOwn(serverId)) {
        const { name, host, port } = yield* own.change(input);
        const keeper = yield* books.machineId;
        return { id: serverId, server: { name, host, port, keeper, isRunHere: true } };
      }
      const server = yield* serverOf(serverId);
      if (input.port === undefined) {
        return yield* fail("mt3 does not run this server, so only its port can be changed.");
      }
      yield* dolt.ask({ ...(yield* adminOf(serverId)), port: input.port }, ["SELECT 1"]);
      return { id: serverId, server: { ...server, port: input.port } };
    }),
    remove: Effect.fn("BeadsServers.remove")(function* (serverId) {
      const [first] = yield* isUsed(serverId);
      if (first !== undefined) {
        return yield* fail(
          `The notes of ${first.owner.name} are on this server. Move them or stop them first.`,
        );
      }
      yield* (yield* isOwn(serverId)) ? own.remove : secrets.remove(BeadsKeeper.secretOf(serverId));
    }),
    state: Effect.fn("BeadsServers.state")(function* (serverId) {
      const isHere = yield* isOwn(serverId);
      const reach = isHere
        ? ((yield* own.settings)?.reach ?? "machine")
        : isLoopback((yield* serverOf(serverId)).host)
          ? "machine"
          : "network";
      const found = yield* lookAt(serverId, isHere).pipe(
        Effect.map((seen) => ({ ...seen, problem: null })),
        Effect.catch(({ message }) =>
          Effect.succeed({
            version: null,
            databases: [],
            problem: {
              kind:
                message === BeadsKeeper.NO_MAIN_KEY ? ("noMainKey" as const) : ("down" as const),
              message,
            },
          }),
        ),
      );
      return {
        ...found,
        reach,
        bytes: isHere ? yield* own.bytes : null,
        copies: isHere ? yield* own.copies : { every: "none", folder: null, bytes: 0 },
      };
    }),
    replaceKey: Effect.fn("BeadsServers.replaceKey")(function* (book) {
      if (book.place.kind !== "server") return yield* fail("These notes need no key.");
      const { serverId } = book.place;
      const admin = yield* adminOf(serverId);
      const before = yield* keys.loginOf(book);
      if (before === null) return yield* fail("This machine does not have the key of these notes.");
      const { user } = before;
      if (user !== book.database) {
        return yield* fail(
          `These notes sign in as ${user}, which others may use too, so its key stays as it is.`,
        );
      }
      const [hosts] = yield* dolt.ask(admin, [
        `SELECT host FROM mysql.user WHERE user = ${Dolt.quoted(user)}`,
      ]);
      const setKey = (key: Redacted.Redacted) =>
        dolt.ask(
          admin,
          (hosts ?? []).flatMap(({ host }) =>
            typeof host === "string"
              ? [
                  `ALTER USER ${Dolt.quoted(user)}@${Dolt.quoted(host)} IDENTIFIED BY ${Dolt.quoted(Redacted.value(key))}`,
                ]
              : [],
          ),
        );
      if ((hosts?.length ?? 0) === 0) {
        return yield* fail(`The server has no login ${user} any more.`, "not_found");
      }
      const key = yield* secrets.newKey;
      const { list } = yield* books.here(book);
      const keeper = keys.keeperFolder(serverId, book.database);
      const folders = [
        ...((yield* readList(keeper).pipe(Effect.provideContext(files))) === null ? [] : [keeper]),
        // Another list would take a key that opens nothing of it.
        ...(list === null || list.isOnDisk || !(yield* books.isOfPlace(book, list))
          ? []
          : [list.folder]),
      ];
      const keep = (which: Redacted.Redacted) =>
        Effect.forEach(folders, (folder) => writeKey(folder, which)).pipe(
          Effect.provideContext(files),
          Effect.mapError(() => fail("The new key could not be saved, so the old one stays.")),
        );
      // Either both the server and this machine have the new one, or neither.
      yield* setKey(key).pipe(
        Effect.andThen(keep(key)),
        Effect.onError(() =>
          Effect.ignore(setKey(before.key).pipe(Effect.andThen(keep(before.key)))),
        ),
        Effect.uninterruptible,
      );
      yield* books.changed;
      return yield* keys.giveAll(book);
    }),
    giveKey: keys.give,
  });
});

export const layer = Layer.effect(BeadsServers, make);
