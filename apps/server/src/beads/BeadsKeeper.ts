/**
 * What only the keeper of a server can do, as it alone has the main key: stop every machine from
 * writing to a book there, copy a book out of a server or into one with its history, and make and
 * delete a database. Another of the user's machines asks for it over its link while it moves a book.
 */
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";

import {
  BeadsBook,
  BeadsBookId,
  BeadsError,
  type BeadsServer,
  BeadsServerId,
} from "@t3tools/contracts/beads";
import {
  COPY_PIECE_BYTES,
  type PeerLinkBeadsKeyRequest,
  type PeerLinkBeadsKeyResponse,
} from "@t3tools/contracts/beadsKey";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { type BookRecord, readBeadsServers, takesPart } from "@t3tools/shared/beadsBooks";
import { pinToken } from "@t3tools/shared/workspaces";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { LoopbackHost } from "../peer/PeerLinks.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsSecrets from "./BeadsSecrets.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";
import { everybodyWrites, letMainCopy, mainCopied, onlyRead } from "./serverRules.ts";
import { makeServerFolders } from "./serverFolders.ts";

/** A book's database, and the move that asks. */
export interface OnServer {
  readonly bookId: BeadsBookId;
  readonly serverId: BeadsServerId;
  readonly database: string;
  readonly move: string;
}
type MoveRequest = Exclude<PeerLinkBeadsKeyRequest, { kind: "want" | "give" }>;

export class BeadsKeeper extends Context.Service<
  BeadsKeeper,
  {
    /** The server mt3 runs on this machine. */
    readonly ownId: Effect.Effect<BeadsServerId>;
    readonly isOwn: (serverId: BeadsServerId) => Effect.Effect<boolean>;
    readonly servers: Effect.Effect<ReadonlyMap<BeadsServerId, BeadsServer>, BeadsError>;
    readonly serverOf: (serverId: BeadsServerId) => Effect.Effect<BeadsServer, BeadsError>;
    readonly adminOf: (serverId: BeadsServerId) => Effect.Effect<Dolt.DoltLogin, BeadsError>;
    /** Whether the server has such a database that agents may write to. Old notes of a move are none. */
    readonly isThere: (
      at: Pick<OnServer, "serverId" | "database">,
    ) => Effect.Effect<boolean, BeadsError>;
    /** Only here on the keeper: a new database with a login of its own, and without notes. */
    readonly make: (
      at: Omit<OnServer, "move">,
      prefix: string,
    ) => Effect.Effect<BeadsSecrets.Login, BeadsError>;
    /** Only for a database that was made a moment ago and that nobody writes to. */
    readonly discard: (at: Omit<OnServer, "move">) => Effect.Effect<void, BeadsError>;

    /* All others work from every machine of the user. */

    /**
     * Nobody writes to the database afterwards, whatever their login. It ends by itself when this
     * machine no longer says that it is at work, so a killed mt3 leaves no book that is stuck.
     */
    readonly hold: (at: OnServer) => Effect.Effect<void, BeadsError>;
    /** Fails when the database was let go in between, so somebody may have written. */
    readonly keepHolding: (at: OnServer) => Effect.Effect<void, BeadsError>;
    /** With `isMoved` the notes there are only to read for good. */
    readonly letGo: (at: OnServer, isMoved: boolean) => Effect.Effect<void, BeadsError>;
    /** Copies a held database with its history into a folder that is not there yet. */
    readonly copyOut: (at: OnServer, folder: string) => Effect.Effect<void, BeadsError>;
    /** Makes a database of such a copy. */
    readonly bringIn: (
      at: OnServer & { readonly prefix: string },
      folder: string,
    ) => Effect.Effect<BeadsSecrets.Login, BeadsError>;
    /** Deletes what `bringIn` made, as long as no entry names it. */
    readonly takeBack: (at: OnServer) => Effect.Effect<void, BeadsError>;
    /** What another of the user's machines asks over its link. */
    readonly receive: (
      from: EnvironmentId,
      request: MoveRequest,
    ) => Effect.Effect<PeerLinkBeadsKeyResponse>;
  }
>()("t3/beads/BeadsKeeper") {}

/** So long a database stays held when nothing is heard of the machine that moves it. */
const HELD_FOR = Duration.minutes(10);
const TRY_AGAIN = Duration.minutes(1);
/** A server that just started knows its links' sessions a few seconds later. */
const UNTIL_KNOWN = Duration.seconds(3);

const Held = Schema.Struct({
  bookId: BeadsBookId,
  serverId: BeadsServerId,
  database: Schema.String,
  move: Schema.String,
  /** Null for notes that were moved away. */
  until: Schema.NullOr(Schema.Number),
});
const Made = Schema.Struct({
  bookId: BeadsBookId,
  serverId: BeadsServerId,
  database: Schema.String,
  move: Schema.String,
  /** Said by the server. Until then somebody else may have made the database of this name. */
  isMade: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** The move did not work out. */
  isUnwanted: Schema.Boolean,
});
const State = Schema.Struct({
  held: Schema.Record(Schema.String, Held),
  made: Schema.Record(Schema.String, Made),
});
type State = typeof State.Type;
const NOTHING: State = { held: {}, made: {} };
const StateJson = Schema.fromJsonString(State);
const decodeState = Schema.decodeEffect(StateJson);
const encodeState = Schema.encodeEffect(StateJson);

const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });
export const NO_MAIN_KEY =
  "mt3 does not have the main key of this server, because it was connected by hand. The notes work as before, but mt3 cannot make new keys or new databases there, move these notes, or show sizes.";

/** A login of such a name would be the server's own, or look like it. */
const RESERVED = new Set(["root", "mysql", "sys", "dolt", "admin", "test"]);

/** Where the main key of a server lies that mt3 only connects to. */
export const secretOf = (serverId: BeadsServerId) => `beads-server-${serverId}`;
const keyOf = ({ serverId, database }: Pick<OnServer, "serverId" | "database">) =>
  `${serverId}/${database}`;
const without = <Value>(record: Readonly<Record<string, Value>>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const isIn = (book: Pick<BeadsBook, "place" | "database">, at: Omit<OnServer, "move" | "bookId">) =>
  book.place.kind === "server" &&
  book.place.serverId === at.serverId &&
  book.database === at.database;

const make = Effect.gen(function* () {
  const books = yield* BeadsBooks.BeadsBooks;
  const keys = yield* BeadsKeys.BeadsKeys;
  const links = yield* BeadsKeys.BeadsKeyLinks;
  const secrets = yield* BeadsSecrets.BeadsSecrets;
  const dolt = yield* Dolt.Dolt;
  const own = yield* DoltServer.DoltServer;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const isLoopback = yield* LoopbackHost;
  const { connectFolder } = yield* makeServerFolders;
  const root = path.join(config.stateDir, "beads-server");
  const statePath = path.join(root, "moves.json");
  /** Copies on their way to or from another machine, each in a folder of its move. */
  const onTheWay = path.join(root, "moving");
  /** One decision at a time: nothing is let go while somebody says that it is still needed. */
  const deciding = yield* Semaphore.make(1);
  const writing = yield* Semaphore.make(1);
  const wake = yield* Queue.sliding<void>(1);

  const ownId = Effect.map(books.machineId, (machine) => pinToken(`run/${machine}`));
  const servers = settings.getSettings.pipe(
    Effect.map(({ everywhere }) => readBeadsServers(everywhere)),
    Effect.mapError(() => fail("The settings of this machine could not be read.")),
  );
  const serverOf = Effect.fnUntraced(function* (serverId: BeadsServerId) {
    const server = (yield* servers).get(serverId);
    if (server !== undefined) return server;
    return yield* fail(
      "This machine does not know this server yet. Try again in a moment.",
      "not_found",
    );
  });
  const isOwn = Effect.fnUntraced(function* (serverId: BeadsServerId) {
    return serverId === (yield* ownId) && (yield* own.settings) !== null;
  });
  const adminOf = Effect.fnUntraced(function* (serverId: BeadsServerId) {
    if (yield* isOwn(serverId)) return yield* own.admin;
    const { host, port } = yield* serverOf(serverId);
    const login = yield* secrets.get(secretOf(serverId));
    return login === null ? yield* fail(NO_MAIN_KEY, "not_found") : { host, port, ...login };
  });

  const readState = fs.exists(statePath).pipe(
    Effect.flatMap((isThere) =>
      isThere ? Effect.flatMap(fs.readFileString(statePath), decodeState) : Effect.succeed(NOTHING),
    ),
    Effect.mapError(() => fail(`${statePath} could not be read.`)),
  );
  const changeState = Effect.fnUntraced(
    function* (change: (state: State) => State) {
      const contents = yield* encodeState(change(yield* readState));
      yield* writeFileStringAtomically({ filePath: statePath, contents });
    },
    Effect.provideContext(files),
    Effect.mapError(() => fail("What mt3 does on the server could not be noted.")),
    writing.withPermits(1),
  );
  const noteHeld = (held: typeof Held.Type) =>
    changeState((state) => ({ ...state, held: { ...state.held, [keyOf(held)]: held } }));

  /* A new database. */

  /** Dolt reads and writes copies itself, in files. */
  const onThisDisk = Effect.fnUntraced(function* (serverId: BeadsServerId, host: string) {
    if ((yield* isOwn(serverId)) || isLoopback(host)) return;
    const mine = new Set(
      Object.values(NodeOS.networkInterfaces()).flatMap((all) =>
        (all ?? []).map(({ address }) => address),
      ),
    );
    const found = yield* Effect.tryPromise({
      try: () => NodeDnsPromises.lookup(host, { all: true }),
      catch: () => fail(`${host} is not known.`, "unreachable"),
    }).pipe(Effect.orElseSucceed(() => []));
    if (found.some(({ address }) => mine.has(address))) return;
    return yield* fail(
      "This server runs on another computer than the one that has its main key. Notes go in and out of it with their history only where both are on one: add the server with its main key in the mt3 of that computer.",
    );
  });
  const addressOf = (folder: string) => Dolt.quoted(NodeURL.pathToFileURL(folder).href);

  /** Last, as anybody may take the name from then on. */
  const giveUp = Effect.fn("BeadsKeeper.giveUp")(function* (
    admin: Dolt.DoltLogin,
    at: Omit<OnServer, "move">,
  ) {
    yield* dolt.ask(admin, [`DROP USER IF EXISTS ${Dolt.quoted(at.database)}@'%'`]);
    yield* changeState((state) =>
      state.made[keyOf(at)]?.bookId === at.bookId
        ? { ...state, made: without(state.made, keyOf(at)) }
        : state,
    );
  });
  /**
   * Dolt keeps what was deleted until all of it is purged at once. So that is done only when nothing of
   * somebody else is there, who could still bring it back.
   */
  const purge = Effect.fn("BeadsKeeper.purge")(function* (admin: Dolt.DoltLogin, database: string) {
    const { message } = yield* Effect.flip(dolt.ask(admin, ["CALL DOLT_UNDROP()"]));
    if (/can be undropped: (.+)$/.exec(message)?.[1]?.trim() !== database) return;
    yield* dolt.ask(admin, ["CALL DOLT_PURGE_DROPPED_DATABASES()"]);
  });
  const discard: BeadsKeeper["Service"]["discard"] = Effect.fn("BeadsKeeper.discard")(
    function* (at) {
      const { serverId, database } = at;
      const admin = yield* adminOf(serverId);
      yield* dolt.ask(admin, [`DROP DATABASE IF EXISTS ${Dolt.named(database)}`]);
      if (yield* isOwn(serverId)) yield* purge(admin, database).pipe(Effect.ignore);
      // After the database: as long as that is there, these notes can be set up again with this key.
      yield* fs
        .remove(keys.keeperFolder(serverId, database), { recursive: true, force: true })
        .pipe(Effect.ignore);
      yield* giveUp(admin, at);
    },
  );

  const makeFrom = Effect.fn("BeadsKeeper.makeFrom")(function* (
    at: Omit<OnServer, "move">,
    prefix: string,
    copy: { readonly folder: string; readonly move: string } | null,
  ) {
    const { serverId, database, bookId } = at;
    if (RESERVED.has(database)) {
      return yield* fail(`A server uses the name ${database} itself. Choose another one.`);
    }
    const admin = yield* adminOf(serverId);
    const server = (yield* isOwn(serverId)) ? admin : yield* serverOf(serverId);
    if (copy !== null) yield* onThisDisk(serverId, server.host);
    const login: BeadsSecrets.Login = { user: database, key: yield* secrets.newKey };
    const user = `${Dolt.quoted(database)}@'%'`;
    const isTaken = fail(
      `The server has a database ${database} already. Choose another name.`,
      "exists",
    );
    const hasDatabase = Effect.map(dolt.ask(admin, ["SHOW DATABASES"]), ([databases]) =>
      // Dolt takes two names that differ only in capital letters for one.
      databases?.some((row) => String(row.Database).toLowerCase() === database),
    );
    const claim = Effect.gen(function* () {
      if (yield* hasDatabase) return yield* isTaken;
      const logins = dolt.ask(admin, [
        `SELECT user FROM mysql.user WHERE user = ${Dolt.quoted(database)}`,
      ]);
      if (((yield* logins)[0]?.length ?? 0) > 0) return yield* isTaken;
      // First, and only one of two that make it gets it, also from two machines: who has the login has
      // the name, and only that one takes away what is there when something fails.
      yield* dolt
        .ask(admin, [`CREATE USER ${user} IDENTIFIED BY ${Dolt.quoted(Redacted.value(login.key))}`])
        .pipe(
          Effect.catch((error) =>
            Effect.flatMap(
              Effect.orElseSucceed(logins, () => []),
              ([found]) => Effect.fail((found?.length ?? 0) > 0 ? isTaken : error),
            ),
          ),
        );
      yield* changeState(({ held, made }) => ({
        held: without(held, keyOf(at)),
        made:
          copy === null
            ? made
            : {
                ...made,
                [keyOf(at)]: {
                  bookId,
                  serverId,
                  database,
                  move: copy.move,
                  isMade: false,
                  isUnwanted: false,
                },
              },
      })).pipe(Effect.onError(() => Effect.ignore(giveUp(admin, at), { log: true })));
    }).pipe(Effect.uninterruptible, deciding.withPermits(1));

    yield* claim;
    const keeper = keys.keeperFolder(serverId, database);
    /** Only what the server said that this call made is taken away again. */
    let isMade = false;
    return yield* Effect.gen(function* () {
      if (yield* hasDatabase) return yield* isTaken;
      yield* dolt
        .ask(
          admin,
          [
            copy === null
              ? `CREATE DATABASE ${Dolt.named(database)}`
              : `CALL DOLT_BACKUP('restore', ${addressOf(copy.folder)}, ${Dolt.quoted(database)})`,
          ],
          { timeout: "10 minutes" },
        )
        .pipe(
          Effect.tap(() => Effect.sync(() => (isMade = true))),
          Effect.catch((error) =>
            Effect.flatMap(
              Effect.orElseSucceed(hasDatabase, () => true),
              (isThere) =>
                isThere
                  ? fail(
                      `${error.message} A database ${database} may be there now, of somebody else or half made. mt3 leaves it as it is. Look at it there, or choose another name.`,
                      "exists",
                    )
                  : error,
            ),
          ),
        );
      if (copy !== null) {
        yield* changeState((state) => {
          const one = state.made[keyOf(at)];
          return one === undefined
            ? state
            : { ...state, made: { ...state.made, [keyOf(at)]: { ...one, isMade: true } } };
        });
      }
      yield* dolt.ask(admin, [
        everybodyWrites(database),
        `GRANT ALL ON ${Dolt.named(database)}.* TO ${user}`,
      ]);
      yield* connectFolder({ database, prefix }, server, login, keeper);
      yield* fs
        .writeFileString(path.join(keeper, "book"), bookId)
        .pipe(Effect.mapError(() => fail("The notes could not be noted here.")));
      return login;
    }).pipe(
      Effect.onError(() => Effect.ignore(isMade ? discard(at) : giveUp(admin, at), { log: true })),
    );
  });

  const isThere: BeadsKeeper["Service"]["isThere"] = Effect.fn("BeadsKeeper.isThere")(
    function* (at) {
      const [databases] = yield* dolt.ask(yield* adminOf(at.serverId), ["SHOW DATABASES"]);
      if (!databases?.some((row) => row.Database === at.database)) return false;
      return (yield* readState).held[keyOf(at)] === undefined;
    },
  );

  /* Holding. */

  /** Changes that were under way when the database was held could still be saved, so it waits for them. */
  const waitForWriters = Effect.fn("BeadsKeeper.waitForWriters")(function* (
    admin: Dolt.DoltLogin,
    database: string,
  ) {
    const connected = dolt
      .ask(admin, ["SELECT id AS id, db AS db FROM information_schema.processlist"])
      .pipe(
        Effect.map(
          ([rows]) =>
            new Set(
              (rows ?? []).flatMap(({ id, db }) =>
                String(db).split("/")[0]?.toLowerCase() === database.toLowerCase()
                  ? [String(id)]
                  : [],
              ),
            ),
        ),
      );
    const before = yield* connected;
    for (const tries of [60, 20]) {
      for (let attempt = 0; attempt < tries; attempt += 1) {
        const now = yield* connected;
        for (const id of before) if (!now.has(id)) before.delete(id);
        if (before.size === 0) return;
        yield* Effect.sleep("200 millis");
      }
      // Nothing of a change is saved then, and whoever made it hears so.
      for (const id of before) {
        if (/^\d+$/.test(id)) yield* Effect.ignore(dolt.ask(admin, [`KILL ${id}`]));
      }
    }
    return yield* fail("An agent is still writing these notes. Try again in a moment.");
  });

  const free = Effect.fnUntraced(function* ({ serverId, database }: typeof Held.Type) {
    const admin = yield* adminOf(serverId);
    const [databases] = yield* dolt.ask(admin, ["SHOW DATABASES"]);
    if (!databases?.some((row) => row.Database === database)) return;
    yield* dolt.ask(admin, [everybodyWrites(database)]);
  });

  /** mt3 was stopped while the server made it, so nobody knows whose the database is. */
  const leave = Effect.fnUntraced(function* (one: typeof Made.Type) {
    yield* giveUp(yield* adminOf(one.serverId), one);
    yield* Effect.logWarning("A database that mt3 may not have made itself stays on the server", {
      database: one.database,
    });
  });

  /** Brings the servers in line with what is noted. Answers whether something is left to do. */
  const settle = Effect.gen(function* () {
    const { held, made } = yield* readState;
    const all = yield* books.all;
    const known = yield* servers;
    const now = yield* Clock.currentTimeMillis;
    let isLeft = false;
    const attempt = <A>(effect: Effect.Effect<A, BeadsError>) =>
      effect.pipe(
        Effect.catch(({ message }) => {
          isLeft = true;
          return Effect.logWarning("A server for notes waits for its keeper", { message });
        }),
      );
    for (const [key, one] of Object.entries(held)) {
      if (one.until === null || one.until > now) continue;
      const book = all.find(({ id }) => id === one.bookId);
      const isMoved = book !== undefined && !isIn(book, one);
      const isGone = !(yield* isOwn(one.serverId)) && !known.has(one.serverId);
      yield* attempt(
        isMoved
          ? noteHeld({ ...one, until: null })
          : (isGone ? Effect.void : free(one)).pipe(
              Effect.andThen(
                changeState((state) => ({ ...state, held: without(state.held, key) })),
              ),
            ),
      );
    }
    for (const [key, one] of Object.entries(made)) {
      const isUsed = all.some((book) => book.id === one.bookId && isIn(book, one));
      if (isUsed) {
        yield* attempt(changeState((state) => ({ ...state, made: without(state.made, key) })));
      } else if (one.isUnwanted) yield* attempt(one.isMade ? discard(one) : leave(one));
    }
    return isLeft;
  }).pipe(deciding.withPermits(1), Effect.withSpan("BeadsKeeper.settle"));

  const holdHere = Effect.fn("BeadsKeeper.holdHere")(function* (at: OnServer) {
    const { database, serverId, bookId, move } = at;
    const admin = yield* adminOf(serverId);
    yield* Effect.gen(function* () {
      const before = (yield* readState).held[keyOf(at)];
      const now = yield* Clock.currentTimeMillis;
      if (before !== undefined && before.move !== move) {
        if (before.until === null) {
          return yield* fail(
            "These notes were moved somewhere else, and here are only the old ones.",
          );
        }
        if (before.until > now) return yield* fail("These notes are being moved already.");
      }
      const until = now + Duration.toMillis(HELD_FOR);
      // First, so that it is let go wherever this stops.
      yield* noteHeld({ bookId, serverId, database, move, until });
      yield* dolt.ask(admin, [onlyRead(database)]);
      yield* Queue.offer(wake, undefined);
    }).pipe(deciding.withPermits(1));
    yield* waitForWriters(admin, database).pipe(
      Effect.onError(() => Effect.ignore(letGoHere(at, false))),
    );
  });
  const keepHoldingHere = Effect.fn("BeadsKeeper.keepHoldingHere")(function* (at: OnServer) {
    const held = (yield* readState).held[keyOf(at)];
    const now = yield* Clock.currentTimeMillis;
    if (held?.move !== at.move || held.until === null || held.until <= now) {
      return yield* fail("The server let the notes go meanwhile. Try it again.");
    }
    yield* noteHeld({ ...held, until: now + Duration.toMillis(HELD_FOR) });
  }, deciding.withPermits(1));
  const letGoHere = Effect.fn("BeadsKeeper.letGoHere")(function* (at: OnServer, isMoved: boolean) {
    yield* Effect.gen(function* () {
      const held = (yield* readState).held[keyOf(at)];
      if (held?.move === at.move) yield* noteHeld({ ...held, until: isMoved ? null : 0 });
    }).pipe(deciding.withPermits(1));
    // The server may be off. Then it waits for it.
    if (yield* settle) yield* Queue.offer(wake, undefined);
  });

  const copyOutHere = Effect.fn("BeadsKeeper.copyOutHere")(function* (
    at: OnServer,
    folder: string,
  ) {
    const { serverId, database } = at;
    yield* keepHoldingHere(at);
    const admin = yield* adminOf(serverId);
    yield* onThisDisk(serverId, admin.host);
    yield* fs
      .makeDirectory(path.dirname(folder), { recursive: true, mode: 0o700 })
      .pipe(Effect.mapError(() => fail(`${folder} could not be made.`)));
    // What is compared at the end would show a note that somebody with the main key writes meanwhile.
    yield* Effect.acquireUseRelease(
      dolt.ask(admin, [letMainCopy(database, admin.user)]),
      () =>
        dolt.ask(admin, [`CALL DOLT_BACKUP('sync-url', ${addressOf(folder)})`], {
          database,
          timeout: "10 minutes",
        }),
      () =>
        dolt
          .ask(admin, [mainCopied(database, admin.user)])
          .pipe(Effect.retry({ times: 3 }), Effect.ignore({ log: true })),
    );
    const isThere = yield* fs
      .access(path.join(folder, "manifest"), { readable: true })
      .pipe(Effect.isSuccess);
    if (!isThere) return yield* fail("The server made no copy of the notes that mt3 can read.");
  });

  const takeBackHere = Effect.fn("BeadsKeeper.takeBackHere")(function* (at: OnServer) {
    yield* changeState(({ held, made }) => {
      const one = made[keyOf(at)];
      return {
        held,
        made: one?.move === at.move ? { ...made, [keyOf(at)]: { ...one, isUnwanted: true } } : made,
      };
    }).pipe(deciding.withPermits(1));
    if (yield* settle) yield* Queue.offer(wake, undefined);
  });

  /* Asked over a link. */

  const ask = Effect.fn("BeadsKeeper.ask")(function* (keeper: EnvironmentId, request: MoveRequest) {
    let sent = yield* links.send(keeper, request);
    for (let tries = 0; tries < 3 && sent.reason === "not_known_yet"; tries++) {
      yield* Effect.sleep(UNTIL_KNOWN);
      sent = yield* links.send(keeper, request);
    }
    if (sent.outcome === "done") return sent;
    if (sent.outcome === "refused" && sent.problem !== undefined) return yield* fail(sent.problem);
    return yield* fail(
      `The machine that has the main key of the server did not do its part: ${BeadsKeys.WHY[sent.reason ?? "failed"]}.`,
      sent.outcome === "unsent" ? "unreachable" : "failed",
    );
  });
  /** Null when this machine is the keeper itself. */
  const keeperOf = Effect.fnUntraced(function* (serverId: BeadsServerId) {
    if (yield* isOwn(serverId)) return null;
    const { keeper } = yield* serverOf(serverId);
    return keeper === (yield* books.machineId) ? null : keeper;
  });

  const unreadable = () => fail("The copy of the notes could not be read or written here.");
  const filesIn = Effect.fnUntraced(function* (folder: string) {
    const names = yield* fs.readDirectory(folder, { recursive: true });
    const all = yield* Effect.forEach(names, (name) =>
      Effect.map(fs.stat(path.join(folder, name)), ({ type, size }) => ({
        file: name.replaceAll("\\", "/"),
        bytes: Number(size),
        isFile: type === "File",
      })),
    );
    return all.flatMap(({ isFile, ...one }) => (isFile && one.bytes > 0 ? [one] : []));
  }, Effect.mapError(unreadable));
  const readPiece = (file: string, at: number) =>
    fs.stream(file, { offset: at, bytesToRead: COPY_PIECE_BYTES }).pipe(
      Stream.runCollect,
      Effect.map((chunks) => Buffer.concat(chunks)),
      Effect.mapError(unreadable),
    );
  const writePiece = Effect.fnUntraced(function* (file: string, at: number, data: Uint8Array) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 });
    if (at === 0) return yield* fs.writeFile(file, data, { mode: 0o600 });
    // One that was sent twice would be in there twice.
    if (Number((yield* fs.stat(file)).size) !== at) return yield* unreadable();
    yield* fs.writeFile(file, data, { flag: "a" });
  }, Effect.mapError(unreadable));

  const copyOut: BeadsKeeper["Service"]["copyOut"] = Effect.fn("BeadsKeeper.copyOut")(
    function* (at, folder) {
      const keeper = yield* keeperOf(at.serverId);
      if (keeper === null) return yield* copyOutHere(at, folder);
      const { files: copied = [] } = yield* ask(keeper, { kind: "copyOut", ...at });
      const { bookId, move } = at;
      for (const { file, bytes } of copied) {
        for (let done = 0; done < bytes;) {
          const { data } = yield* ask(keeper, { kind: "read", bookId, move, file, at: done });
          const piece = Buffer.from(data ?? "", "base64");
          if (piece.length === 0) return yield* unreadable();
          yield* writePiece(path.join(folder, file), done, piece);
          done += piece.length;
        }
      }
    },
  );
  const bringIn: BeadsKeeper["Service"]["bringIn"] = Effect.fn("BeadsKeeper.bringIn")(function* (
    { prefix, ...at },
    folder,
  ) {
    const keeper = yield* keeperOf(at.serverId);
    if (keeper === null) return yield* makeFrom(at, prefix, { folder, move: at.move });
    const { bookId, move } = at;
    for (const { file, bytes } of yield* filesIn(folder)) {
      for (let done = 0; done < bytes;) {
        const piece = yield* readPiece(path.join(folder, file), done);
        const data = piece.toString("base64");
        yield* ask(keeper, { kind: "write", bookId, move, file, at: done, data });
        done += piece.length;
      }
    }
    return yield* keys.awaitFrom(keeper, bookId, ask(keeper, { kind: "bringIn", ...at, prefix }));
  });

  const answer = Effect.fn("BeadsKeeper.answer")(function* (
    from: EnvironmentId,
    request: MoveRequest,
    book: BookRecord,
  ) {
    const done = { outcome: "done" } as const;
    const folder = path.join(onTheWay, request.move);
    const clear = Effect.ignore(fs.remove(folder, { recursive: true, force: true }));
    switch (request.kind) {
      case "hold":
        if (!isIn(book, request))
          return yield* fail("These notes are not on this server any more.");
        yield* holdHere(request);
        return done;
      case "keepHolding":
        yield* keepHoldingHere(request);
        return done;
      case "letGo":
        yield* clear;
        yield* letGoHere(request, request.isMoved);
        return done;
      case "copyOut":
        yield* clear;
        yield* copyOutHere(request, folder);
        return { ...done, files: yield* filesIn(folder) };
      case "read":
        return {
          ...done,
          data: (yield* readPiece(path.join(folder, request.file), request.at)).toString("base64"),
        };
      case "write":
        if (request.data === undefined) return { outcome: "ready" } as const;
        yield* writePiece(
          path.join(folder, request.file),
          request.at,
          Buffer.from(request.data, "base64"),
        );
        return done;
      case "bringIn": {
        const { user, key } = yield* makeFrom(request, request.prefix, {
          folder,
          move: request.move,
        }).pipe(Effect.ensuring(clear));
        const sent = yield* links.send(from, {
          kind: "give",
          bookId: book.id,
          serverId: request.serverId,
          user,
          key,
        });
        if (sent.outcome === "done") return done;
        yield* Effect.ignore(discard(request), { log: true });
        return sent.outcome === "unsent"
          ? ({ outcome: "refused", reason: "no_way_back" } as const)
          : sent;
      }
      case "takeBack":
        yield* clear;
        yield* takeBackHere(request);
        return done;
    }
  });
  const receive: BeadsKeeper["Service"]["receive"] = Effect.fn("BeadsKeeper.receive")(
    function* (from, request) {
      const book = (yield* books.all).find(({ id }) => id === request.bookId);
      if (book === undefined) return { outcome: "refused", reason: "no_book" } as const;
      if (!takesPart(book, from)) return { outcome: "refused", reason: "takes_no_part" } as const;
      return yield* answer(from, request, book);
    },
    Effect.catch(({ message: problem }) =>
      Effect.succeed({ outcome: "refused", reason: "failed", problem } as const),
    ),
  );

  /** Here on the keeper, or over the link to it. */
  const either = (
    at: OnServer,
    here: Effect.Effect<void, BeadsError>,
    request: MoveRequest,
  ): Effect.Effect<void, BeadsError> =>
    Effect.flatMap(keeperOf(at.serverId), (keeper) =>
      keeper === null ? here : Effect.asVoid(ask(keeper, request)),
    );

  yield* forkParked(
    Effect.gen(function* () {
      // Of moves that this server was stopped in.
      yield* Effect.ignore(fs.remove(onTheWay, { recursive: true, force: true }));
      const changes = yield* books.changes;
      yield* changes.pipe(
        Stream.runForEach(() => Queue.offer(wake, undefined)),
        Effect.forkScoped,
      );
      for (;;) {
        const isLeft = yield* settle;
        const now = yield* Clock.currentTimeMillis;
        const again = Duration.toMillis(TRY_AGAIN);
        const waits = Object.values((yield* readState).held).flatMap(({ until }) =>
          until === null ? [] : [until > now ? until - now + 1 : again],
        );
        if (isLeft) waits.push(again);
        yield* waits.length === 0
          ? Queue.take(wake)
          : Effect.timeoutOption(Queue.take(wake), Duration.millis(Math.min(...waits)));
      }
    }).pipe(
      Effect.scoped,
      Effect.catchCause((cause) =>
        Effect.logWarning("Held notes were not looked after", { cause }),
      ),
      Effect.andThen(Effect.sleep(TRY_AGAIN)),
      Effect.forever,
    ),
  );

  return BeadsKeeper.of({
    ownId,
    isOwn,
    servers,
    serverOf,
    adminOf,
    isThere,
    make: Effect.fn("BeadsKeeper.make")((at, prefix) => makeFrom(at, prefix, null)),
    discard,
    hold: Effect.fn("BeadsKeeper.hold")((at) => either(at, holdHere(at), { kind: "hold", ...at })),
    keepHolding: Effect.fn("BeadsKeeper.keepHolding")((at) =>
      either(at, keepHoldingHere(at), { kind: "keepHolding", ...at }),
    ),
    letGo: Effect.fn("BeadsKeeper.letGo")((at, isMoved) =>
      either(at, letGoHere(at, isMoved), { kind: "letGo", ...at, isMoved }),
    ),
    takeBack: Effect.fn("BeadsKeeper.takeBack")((at) =>
      either(at, takeBackHere(at), { kind: "takeBack", ...at }),
    ),
    copyOut,
    bringIn,
    receive,
  });
});

export const layer = Layer.effect(BeadsKeeper, make);
