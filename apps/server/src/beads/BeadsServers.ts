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
  type BeadsServer,
  type BeadsServerId,
  type BeadsServerMade,
  type BeadsServerState,
  type BeadsSetUpInput,
  type BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import { type EnvironmentId, PortSchema } from "@t3tools/contracts/baseSchemas";
import { beadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  beadsBookId,
  type BookRecord,
  readBeadsServers,
  takesPart,
} from "@t3tools/shared/beadsBooks";
import { pinToken } from "@t3tools/shared/workspaces";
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
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsSecrets from "./BeadsSecrets.ts";
import { KEY_VARIABLE, readLogin, writeKey } from "./bookKeys.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";
import { type NoteList, readList } from "./noteLists.ts";
import { INIT_FLAGS, type Report } from "./parts.ts";

type ServerPlace = Extract<BeadsNewPlace, { kind: "server" }>;

export class BeadsServers extends Context.Service<
  BeadsServers,
  {
    /** Asked of the server's keeper. Null for `folder` when it has no folder of the owner. */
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
    /** Points `folder` at a book on a server, once this machine has its key. */
    readonly connect: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    /** This machine forgets the key. The notes stay on the server. */
    readonly stop: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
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

type Names = Pick<BeadsBook, "database" | "prefix">;

/** A login of such a name would be the server's own, or look like it. */
const RESERVED = new Set(["root", "mysql", "sys", "dolt", "admin", "test"]);

/** What `bd` keeps of a list whose notes are on a server. Anything else may be the user's. */
const OF_A_CONNECTION =
  /^(?:\.env|\.gitignore|\.local_version|README\.md|config\.yaml|metadata\.json|last-touched|(?:sync|push)-state\.json|dolt|dolt-server\..*|.*\.lock)$/;

/** The folders mt3 connected itself, and to what. Lists the user connected by hand are not in it. */
const Connected = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      folder: Schema.String,
      serverId: Schema.String,
      database: Schema.String,
      host: Schema.String,
      port: Schema.Number,
      /** Of the entry that said these notes were stopped, which was still there when it connected. */
      stoppedBefore: Schema.optionalKey(Schema.String),
    }),
  ),
);
type Connected = typeof Connected.Type;
const decodeConnected = Schema.decodeEffect(Connected);
const encodeConnected = Schema.encodeEffect(Connected);

const Metadata = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeMetadata = Schema.decodeEffect(Metadata);
const encodeMetadata = Schema.encodeEffect(Metadata);

const Shown = Schema.Struct({
  host: Schema.String,
  port: PortSchema,
  user: Schema.String,
  connection_ok: Schema.Boolean,
});
const Settings = Schema.Struct({
  issue_prefix: Schema.optional(Schema.String),
  /** With it, bd writes new notes into another list. */
  "routing.mode": Schema.optional(Schema.String),
});

const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });
const FOLLOW_AGAIN = Duration.minutes(10);
const NO_MAIN_KEY =
  "mt3 does not have the main key of this server, because it was connected by hand. The notes work as before, but mt3 cannot make new keys or new databases there, or show sizes.";

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const keys = yield* BeadsKeys.BeadsKeys;
  const secrets = yield* BeadsSecrets.BeadsSecrets;
  const dolt = yield* Dolt.Dolt;
  const own = yield* DoltServer.DoltServer;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const connectedPath = path.join(config.stateDir, "beads-server", "connected.json");
  const writing = yield* Semaphore.make(1);
  const isLoopback = yield* LoopbackHost;

  const ownId = Effect.map(books.machineId, (machine) => pinToken(`run/${machine}`));
  /** The same from every machine, except for one that each would call by the same name. */
  const idOf = Effect.fnUntraced(function* (host: string, port: number) {
    const at = `${host.toLowerCase()}:${port}`;
    return pinToken(isLoopback(host) ? `${yield* books.machineId}/${at}` : at);
  });
  const secretOf = (serverId: BeadsServerId) => `beads-server-${serverId}`;

  const settingsUnread = () => fail("The settings of this machine could not be read.");
  const servers = settings.getSettings.pipe(
    Effect.map(({ everywhere }) => readBeadsServers(everywhere)),
    Effect.mapError(settingsUnread),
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
    return login === null ? yield* fail(NO_MAIN_KEY) : { host, port, ...login };
  });

  const readConnected = fs.readFileString(connectedPath).pipe(
    Effect.flatMap(decodeConnected),
    Effect.orElseSucceed((): Connected => ({})),
  );
  const keepConnected = Effect.fnUntraced(
    function* (bookId: string, to: Connected[string] | null) {
      const { [bookId]: _before, ...others } = yield* readConnected;
      const contents = yield* encodeConnected(to === null ? others : { ...others, [bookId]: to });
      yield* writeFileStringAtomically({ filePath: connectedPath, contents }).pipe(
        Effect.provideContext(files),
      );
    },
    Effect.mapError(() => fail("What is connected here could not be saved.")),
    writing.withPermits(1),
  );

  const settingsOf = Effect.fnUntraced(function* (folder: string) {
    const found = yield* bd.read({ folder, args: ["config", "list"] }, Settings);
    if (found["routing.mode"] === undefined) return found;
    return yield* fail(`bd puts new notes of ${folder} into another list (routing.mode).`);
  });

  /** In `config.yaml`, where `bd` wants the port; it warns about the one in `metadata.json`. */
  const pointAt = Effect.fnUntraced(
    function* (folder: string, { host, port }: Pick<BeadsServer, "host" | "port">) {
      const beads = path.join(folder, ".beads");
      const metadataPath = path.join(beads, "metadata.json");
      yield* bd.write({
        folder,
        args: ["config", "set", "dolt.port", String(port)],
        // It opens the notes before it saves the setting, and only these win over the old address.
        env: { BEADS_DOLT_SERVER_HOST: host, BEADS_DOLT_SERVER_PORT: String(port) },
      });
      const { dolt_server_port: _port, ...metadata } = yield* fs
        .readFileString(metadataPath)
        .pipe(Effect.flatMap(decodeMetadata));
      yield* writeFileStringAtomically({
        filePath: metadataPath,
        contents: yield* encodeMetadata({ ...metadata, dolt_server_host: host }),
      });
      // What bd last used would win.
      yield* fs.remove(path.join(beads, "dolt-server.port"), { force: true });
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The server's address could not be saved."),
    ),
  );

  /** Whether `.beads` holds nothing but a connection, so it can go without losing a note. */
  const isOnlyConnection = Effect.fnUntraced(function* (folder: string) {
    const beads = path.join(folder, ".beads");
    const names = yield* fs.readDirectory(beads);
    if (!names.every((name) => OF_A_CONNECTION.test(name))) return false;
    return (
      !names.includes("dolt") || (yield* fs.readDirectory(path.join(beads, "dolt"))).length === 0
    );
  });
  const removeConnection = Effect.fnUntraced(function* (folder: string) {
    // Half of it would be worse: without its settings bd starts an empty list in what is left.
    yield* fs.remove(path.join(folder, ".beads"), { recursive: true, force: true });
    yield* fs.remove(path.join(folder, ".beads.gate.lock"), { force: true });
  });

  /** Points a folder without notes at a database, as `bd` itself does it. */
  const connectFolder = Effect.fn("BeadsServers.connectFolder")(
    function* (
      { database, prefix }: Names,
      server: Pick<BeadsServer, "host" | "port">,
      { user, key }: BeadsSecrets.Login,
      folder: string,
    ) {
      const beads = path.join(folder, ".beads");
      const wasThere = yield* fs.exists(beads);
      if (wasThere && ((yield* readList(folder)) !== null || !(yield* isOnlyConnection(folder)))) {
        return yield* fail(
          `There are other notes in ${folder} already. They were left as they are: move or stop them first.`,
          "exists",
        );
      }
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* Effect.gen(function* () {
        yield* bd.write({
          folder,
          args: [
            "init",
            ...INIT_FLAGS,
            "--server",
            "--external",
            `--server-host=${server.host}`,
            `--server-port=${server.port}`,
            `--server-user=${user}`,
            `--database=${database}`,
            `--prefix=${prefix}`,
          ],
          // The address once more: only then bd believes that one on another machine is meant.
          env: { [KEY_VARIABLE]: Redacted.value(key), BEADS_DOLT_SERVER_HOST: server.host },
        });
        yield* writeKey(folder, key);
        // Else bd starts an empty server of its own, where Dolt is installed, when this one is off.
        yield* bd.write({ folder, args: ["config", "set", "dolt.auto-start", "false"] });
        yield* pointAt(folder, server);
        yield* bd.write({ folder, args: ["config", "set", "backup.enabled", "false"] });
        yield* settingsOf(folder);
        yield* bd.counts(folder);
      }).pipe(
        Effect.onError(() => (wasThere ? Effect.void : Effect.ignore(removeConnection(folder)))),
      );
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The folder of these notes could not be written."),
    ),
  );

  /** When the user stopped these notes, or null. Without any entry too: the settings may be lost. */
  const stoppedAt = Effect.fnUntraced(function* (bookId: BeadsBookId) {
    const { everywhere } = yield* settings.getSettings.pipe(Effect.mapError(settingsUnread));
    const entry = everywhere[beadsEntryKey({ bookId, fact: "book" })];
    return entry !== undefined && entry.value === undefined ? entry.setAt : null;
  });

  const connectBook = Effect.fnUntraced(function* (
    book: BeadsBook,
    serverId: BeadsServerId,
    login: BeadsSecrets.Login,
    folder: string,
  ) {
    const { host, port } = yield* serverOf(serverId);
    yield* connectFolder(book, { host, port }, login, folder);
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

  const setUp: BeadsServers["Service"]["setUp"] = Effect.fn("BeadsServers.setUp")(function* (
    { owner, database, prefix, place, folder },
    report,
  ) {
    const { serverId } = place;
    const bookId = beadsBookId(owner);
    const book: BeadsBook = { owner, database, prefix, place: { kind: "server", serverId } };
    yield* report("checking");
    if (RESERVED.has(database)) {
      return yield* fail(`A server uses the name ${database} itself. Choose another one.`);
    }
    const server = yield* serverOf(serverId);
    const admin = yield* adminOf(serverId);
    const keeper = keys.keeperFolder(serverId, database);
    const ownerPath = path.join(keeper, "book");
    const [logins, databases] = yield* dolt.ask(admin, [
      `SELECT user FROM mysql.user WHERE user = ${Dolt.quoted(database)}`,
      "SHOW DATABASES",
    ]);
    const isDatabase = databases?.some((row) => row.Database === database) ?? false;
    if (isDatabase || (logins?.length ?? 0) > 0) {
      const before = yield* fs.readFileString(ownerPath).pipe(Effect.orElseSucceed(() => null));
      const login = yield* readLogin(keeper).pipe(Effect.provideContext(files));
      if (!isDatabase || before !== bookId || login === null) {
        return yield* fail(
          `The server has a database ${database} already. Choose another name.`,
          "exists",
        );
      }
      // The user stopped these notes once. They are still there, and are theirs.
      yield* report("connecting");
      if (folder !== null) {
        yield* connectBook(book, serverId, login, folder);
        yield* books.keepFolder(bookId, folder);
      }
      return { book };
    }

    yield* report("making");
    const login: BeadsSecrets.Login = { user: database, key: yield* secrets.newKey };
    const user = `${Dolt.quoted(database)}@'%'`;
    const undo = Effect.gen(function* () {
      // It was made a moment ago by this very call, so it holds no note.
      yield* Effect.ignore(
        dolt.ask(admin, [`DROP USER IF EXISTS ${user}`, `DROP DATABASE ${Dolt.named(database)}`]),
      );
      yield* Effect.ignore(fs.remove(keeper, { recursive: true, force: true }));
    });
    yield* dolt.ask(admin, [`CREATE DATABASE ${Dolt.named(database)}`]);
    yield* Effect.gen(function* () {
      yield* dolt.ask(admin, [
        `CREATE USER ${user} IDENTIFIED BY ${Dolt.quoted(Redacted.value(login.key))}`,
        `GRANT ALL ON ${Dolt.named(database)}.* TO ${user}`,
      ]);
      yield* connectFolder(book, server, login, keeper);
      yield* fs
        .writeFileString(ownerPath, bookId)
        .pipe(Effect.mapError(() => fail("The notes could not be noted here.")));
      if (folder === null) return;
      yield* report("connecting");
      yield* connectBook(book, serverId, login, folder);
      yield* books.keepFolder(bookId, folder);
    }).pipe(Effect.onError(() => undo));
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

  const connect: BeadsServers["Service"]["connect"] = Effect.fn("BeadsServers.connect")(
    function* (book, folder, report) {
      if (book.place.kind !== "server") return yield* fail("These notes are on no server.");
      const { serverId } = book.place;
      const server = yield* serverOf(serverId);
      if (isLoopback(server.host) && server.keeper !== (yield* books.machineId)) {
        return yield* fail(
          `The server ${server.name} answers only on its own machine. Change who can reach it on its page.`,
          "unreachable",
        );
      }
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

  const disconnect = Effect.fn("BeadsServers.disconnect")(
    function* (bookId: BeadsBookId, folder: string) {
      // What the user connected by hand stays as it is, with their own key.
      if ((yield* readConnected)[bookId]?.folder !== folder) return;
      if (yield* isOnlyConnection(folder)) yield* removeConnection(folder);
      else yield* writeKey(folder, null).pipe(Effect.provideContext(files));
      yield* keepConnected(bookId, null);
    },
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The key could not be removed from this machine."),
    ),
  );
  const stop: BeadsServers["Service"]["stop"] = (book, folder) =>
    disconnect(beadsBookId(book.owner), folder);

  /** For a machine that was taken out, also while it was off: the key would stay here otherwise. */
  const letGo = Effect.fn("BeadsServers.letGo")(function* (bookId: BeadsBookId) {
    const connected = (yield* readConnected)[bookId];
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
    const before = (yield* readConnected)[book.id];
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
      if (!(yield* isOnlyConnection(folder))) return;
      yield* removeConnection(folder);
      yield* connectBook(book, serverId, login, folder);
    }
    yield* books.changed;
  });
  const followAll = Effect.gen(function* () {
    const all = yield* books.all;
    for (const bookId of Object.keys(yield* readConnected)) {
      const book = all.find(({ id }) => id === bookId);
      yield* letGo(bookId).pipe(
        Effect.andThen(book === undefined ? Effect.void : follow(book)),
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
    connect,
    stop,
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
      yield* secrets.set(secretOf(id), { user, key: adminKey });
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
      yield* (yield* isOwn(serverId)) ? own.remove : secrets.remove(secretOf(serverId));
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
              kind: message === NO_MAIN_KEY ? ("noMainKey" as const) : ("down" as const),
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
        ...(list === null || list.isOnDisk ? [] : [list.folder]),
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
