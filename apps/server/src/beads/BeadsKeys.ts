/**
 * The keys of books on servers: where this machine has one, and how the user's other machines get it.
 * Why nobody else gets one stands in docs/internals/19_beads.md.
 */
import { type BeadsBookId, BeadsError, type BeadsKeyGiven } from "@t3tools/contracts/beads";
import type {
  BeadsKeyRefusal,
  PeerLinkBeadsKeyRequest,
  PeerLinkBeadsKeyResponse,
} from "@t3tools/contracts/beadsKey";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { type BookRecord, readBeadsServers, takesPart } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import type { Login } from "./BeadsSecrets.ts";
import { readConnection, readKey, readLogin, writeKey } from "./bookKeys.ts";

export type KeySent =
  | PeerLinkBeadsKeyResponse
  /** `no_link`: this machine has no full-access link to it. */
  | { readonly outcome: "unsent"; readonly reason: "no_link" | "too_old" | "unreachable" };

/** The way to the user's other machines. Without one, as in a test, there are none. */
export const BeadsKeyLinks = Context.Reference<{
  /** The user's own machines that this one has a full-access link to, whether on or off. */
  readonly machines: Effect.Effect<ReadonlyArray<EnvironmentId>>;
  readonly send: (
    machine: EnvironmentId,
    request: PeerLinkBeadsKeyRequest,
  ) => Effect.Effect<KeySent>;
}>("t3/beads/BeadsKeys/BeadsKeyLinks", {
  defaultValue: () => ({
    machines: Effect.succeed([]),
    send: () => Effect.succeed({ outcome: "unsent", reason: "no_link" }),
  }),
});

export class BeadsKeys extends Context.Service<
  BeadsKeys,
  {
    /** Where the keeper of a server has its own connection to a book, whoever's folders are here. */
    readonly keeperFolder: (serverId: string, database: string) => string;
    /** As this machine has it, or null. */
    readonly loginOf: (book: BookRecord) => Effect.Effect<Login | null, BeadsError>;
    /** Asks the user's other machines for it, the server's keeper first. */
    readonly fetch: (book: BookRecord) => Effect.Effect<Login, BeadsError>;
    /** The key of a book that moves to a server, which that machine sends while `making` runs. */
    readonly awaitFrom: (
      machine: EnvironmentId,
      bookId: BeadsBookId,
      making: Effect.Effect<unknown, BeadsError>,
    ) => Effect.Effect<Login, BeadsError>;
    readonly give: (book: BookRecord, machine: EnvironmentId) => Effect.Effect<void, BeadsError>;
    /** To every machine that takes part. One that is off gets it once it is back. */
    readonly giveAll: (book: BookRecord) => Effect.Effect<BeadsKeyGiven, BeadsError>;
    /** What another of the user's machines sent over its link. */
    readonly receive: (
      from: EnvironmentId,
      request: Extract<PeerLinkBeadsKeyRequest, { kind: "want" | "give" }>,
    ) => Effect.Effect<PeerLinkBeadsKeyResponse>;
  }
>()("t3/beads/BeadsKeys") {}

const Waiting = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(EnvironmentId)));
type Waiting = typeof Waiting.Type;
const decodeWaiting = Schema.decodeEffect(Waiting);
const encodeWaiting = Schema.encodeEffect(Waiting);

const TRY_AGAIN = Duration.minutes(10);
/** A server that just started knows its links' sessions a few seconds later. */
const UNTIL_KNOWN = Duration.seconds(3);

export const WHY: Record<BeadsKeyRefusal | "no_link" | "too_old" | "unreachable", string> = {
  not_own_machine: "it does not count this machine as one of yours",
  not_known_yet: "it has not recognized this machine yet; try again in a minute",
  relay_address: "it can only be reached through T3 Connect, which could read the key",
  no_book: "it does not know these notes yet; try again in a minute",
  takes_no_part: "it does not use these notes",
  no_key: "it does not have the key",
  other_login: "it signs in to the server in its own way",
  no_way_back: "it has no link back to this machine; press Link on the machine's page",
  no_link: "it is not linked with full access; press Link on the machine's page",
  too_old: "it needs an update of mt3",
  unreachable: "it does not answer",
  failed: "it could not save or send the key",
};

const failed = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });
const refused = (reason: BeadsKeyRefusal): PeerLinkBeadsKeyResponse => ({
  outcome: "refused",
  reason,
});

const make = Effect.gen(function* () {
  const books = yield* BeadsBooks.BeadsBooks;
  const links = yield* BeadsKeyLinks;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const root = path.join(config.stateDir, "beads-server");
  const waitingPath = path.join(root, "waiting.json");
  const writing = yield* Semaphore.make(1);
  /** Only in memory: `bd` has to make `.beads` before a key can lie there unseen by Git. */
  const received = new Map<BeadsBookId, { readonly place: string; readonly login: Login }>();
  /** A book that moved can have a database of the same name on another server, with another key. */
  const placeOf = ({ place, database }: BookRecord) =>
    place.kind === "server" ? `${place.serverId}/${database}` : "";
  /** Books that move to a server right now. No entry names that place yet. */
  const awaited = new Map<BeadsBookId, { readonly from: EnvironmentId; login: Login | null }>();

  const keeperFolder: BeadsKeys["Service"]["keeperFolder"] = (serverId, database) =>
    path.join(root, "books", serverId, encodeURIComponent(database));
  const ownLogin = (book: BookRecord) =>
    book.place.kind === "server"
      ? readLogin(keeperFolder(book.place.serverId, book.database)).pipe(
          Effect.provideContext(files),
        )
      : Effect.succeed(null);

  const loginOf: BeadsKeys["Service"]["loginOf"] = Effect.fn("BeadsKeys.loginOf")(function* (book) {
    const own = yield* ownLogin(book);
    if (own !== null) return own;
    const { list } = yield* books.here(book);
    return list === null || list.isOnDisk || !(yield* books.isOfPlace(book, list))
      ? null
      : yield* readLogin(list.folder).pipe(Effect.provideContext(files));
  });

  const sendTo = Effect.fn("BeadsKeys.sendTo")(function* (
    book: BookRecord,
    { user, key }: Login,
    machine: EnvironmentId,
  ) {
    if (book.place.kind !== "server") return yield* failed("These notes are on no server.");
    const { serverId } = book.place;
    const sent = yield* links.send(machine, { kind: "give", bookId: book.id, serverId, user, key });
    yield* Effect.logInfo("The key of a book was sent to another of the user's machines", {
      to: machine,
      bookId: book.id,
      outcome: sent.outcome,
      reason: sent.reason,
    });
    return sent;
  });

  const changeWaiting = (change: (waiting: Waiting) => Waiting) =>
    waitingSaved.pipe(
      Effect.map(change),
      Effect.flatMap(encodeWaiting),
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: waitingPath, contents })),
      Effect.provideContext(files),
      Effect.catchCause((cause) =>
        Effect.logWarning("Which machines wait for a key could not be saved", { cause }),
      ),
      writing.withPermits(1),
    );
  const waitingSaved = Effect.gen(function* () {
    if (!(yield* fs.exists(waitingPath))) return {} satisfies Waiting;
    return yield* Effect.flatMap(fs.readFileString(waitingPath), decodeWaiting);
  });
  const readWaiting = waitingSaved.pipe(Effect.orElseSucceed((): Waiting => ({})));
  const noLongerWaits = (bookId: BeadsBookId, machine: EnvironmentId) =>
    changeWaiting(({ [bookId]: machines = [], ...others }) => {
      const left = machines.filter((one) => one !== machine);
      return left.length === 0 ? others : { ...others, [bookId]: left };
    });

  const give: BeadsKeys["Service"]["give"] = Effect.fn("BeadsKeys.give")(function* (book, machine) {
    if (!takesPart(book, machine)) return yield* failed("That machine does not use these notes.");
    const login = yield* loginOf(book);
    if (login === null) return yield* failed("This machine does not have the key of these notes.");
    const sent = yield* sendTo(book, login, machine);
    if (sent.outcome !== "done") {
      return yield* failed(
        `The machine did not get the key: ${WHY[sent.reason ?? "failed"]}.`,
        sent.outcome === "unsent" ? "unreachable" : "failed",
      );
    }
    yield* noLongerWaits(book.id, machine);
  });

  const giveAll: BeadsKeys["Service"]["giveAll"] = Effect.fn("BeadsKeys.giveAll")(function* (book) {
    const login = yield* loginOf(book);
    if (login === null) return yield* failed("This machine does not have the key of these notes.");
    const others = (yield* links.machines).filter((machine) => takesPart(book, machine));
    const all = yield* Effect.forEach(
      others,
      (machine) => Effect.map(sendTo(book, login, machine), (sent) => ({ machine, sent })),
      { concurrency: 4 },
    );
    const concerned = all.filter(({ sent }) => sent.reason !== "takes_no_part");
    const without = concerned.filter(({ sent }) => sent.outcome !== "done");
    yield* changeWaiting(({ [book.id]: _before, ...rest }) =>
      without.length === 0 ? rest : { ...rest, [book.id]: without.map(({ machine }) => machine) },
    );
    const self = yield* books.machineId;
    const { list } = yield* books.here(book);
    return {
      machines: [
        ...(takesPart(book, self) && list !== null ? [{ machine: self, hasKey: true }] : []),
        ...concerned.map(({ machine, sent }) => ({ machine, hasKey: sent.outcome === "done" })),
      ],
    };
  });

  const fetch: BeadsKeys["Service"]["fetch"] = Effect.fn("BeadsKeys.fetch")(function* (book) {
    if (book.place.kind !== "server") return yield* failed("These notes are on no server.");
    const { serverId } = book.place;
    const take = Effect.sync(() => {
      const found = received.get(book.id);
      received.delete(book.id);
      return found?.place === placeOf(book) ? found.login : undefined;
    });
    const before = yield* take;
    if (before !== undefined) return before;
    const self = yield* books.machineId;
    const servers = yield* settings.getSettings.pipe(
      Effect.map(({ everywhere }) => readBeadsServers(everywhere)),
      Effect.orElseSucceed(() => new Map<string, never>()),
    );
    const keeper = servers.get(serverId)?.keeper;
    const others = (yield* links.machines)
      .filter((machine) => machine !== self && (machine === keeper || takesPart(book, machine)))
      .sort((left, right) => Number(right === keeper) - Number(left === keeper));
    const request = { kind: "want", bookId: book.id, serverId, machine: self } as const;
    let why: string | null = null;
    for (const machine of others) {
      let sent = yield* links.send(machine, request);
      for (let tries = 0; tries < 3 && sent.reason === "not_known_yet"; tries++) {
        yield* Effect.sleep(UNTIL_KNOWN);
        sent = yield* links.send(machine, request);
      }
      const login = yield* take;
      if (login !== undefined) return login;
      // The keeper's answer says the most.
      why ??= WHY[sent.reason ?? "failed"];
    }
    return yield* failed(
      why === null
        ? "None of your machines that have the key is linked with this one. Press Link on the machine's page."
        : `This machine did not get the key. The one that has it: ${why}.`,
      "unreachable",
    );
  });

  const awaitFrom: BeadsKeys["Service"]["awaitFrom"] = Effect.fn("BeadsKeys.awaitFrom")(
    function* (machine, bookId, making) {
      const waiting = { from: machine, login: null as Login | null };
      awaited.set(bookId, waiting);
      yield* making.pipe(Effect.ensuring(Effect.sync(() => awaited.delete(bookId))));
      return waiting.login ?? (yield* failed("The key of the new notes did not arrive."));
    },
  );

  const receive: BeadsKeys["Service"]["receive"] = Effect.fn("BeadsKeys.receive")(
    function* (from, request) {
      if (request.kind === "give") {
        const waiting = awaited.get(request.bookId);
        if (waiting?.from === from) {
          if (request.key === undefined) return { outcome: "ready" } as const;
          waiting.login = { user: request.user, key: request.key };
          return { outcome: "done" } as const;
        }
      }
      const book = (yield* books.all).find(({ id }) => id === request.bookId);
      // One of the two may not have heard of a move yet.
      if (book?.place.kind !== "server" || book.place.serverId !== request.serverId) {
        return refused("no_book");
      }
      if (request.kind === "want") {
        if (request.machine !== from) return refused("not_own_machine");
        if (!takesPart(book, from)) return refused("takes_no_part");
        const login = yield* loginOf(book);
        if (login === null) return refused("no_key");
        const sent = yield* sendTo(book, login, from);
        return sent.outcome === "unsent" ? refused("no_way_back") : sent;
      }
      const { user, key } = request;
      // The keeper's own is the right one, and an older one would lock it out.
      if ((yield* ownLogin(book)) !== null) return refused("takes_no_part");
      const { folder, list } = yield* books.here(book);
      if (folder === null || !takesPart(book, yield* books.machineId)) {
        return refused("takes_no_part");
      }
      const connected =
        list !== null && !list.isOnDisk && (yield* books.isOfPlace(book, list))
          ? list.folder
          : null;
      if (connected !== null) {
        const connection = yield* readConnection(connected).pipe(Effect.provideContext(files));
        if (connection?.user !== user) return refused("other_login");
      }
      if (key === undefined) return { outcome: "ready" } as const;
      if (connected === null) received.set(book.id, { place: placeOf(book), login: { user, key } });
      else {
        const before = yield* readKey(connected).pipe(Effect.provideContext(files));
        if (before !== null && Redacted.value(before) === Redacted.value(key)) {
          return { outcome: "done" } as const;
        }
        yield* writeKey(connected, key).pipe(Effect.provideContext(files));
        yield* books.changed;
      }
      return { outcome: "done" } as const;
    },
    Effect.orElseSucceed(() => refused("failed")),
  );

  const giveWaiting = Effect.gen(function* () {
    const waiting = yield* readWaiting;
    const all = yield* books.all;
    const linked = new Set(yield* links.machines);
    for (const [bookId, machines] of Object.entries(waiting)) {
      const book = all.find(({ id }) => id === bookId);
      for (const machine of machines) {
        if (book === undefined || !linked.has(machine) || !takesPart(book, machine)) {
          yield* noLongerWaits(bookId, machine);
        } else yield* give(book, machine).pipe(Effect.ignore);
      }
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Keys could not be given", { cause })),
    Effect.withSpan("BeadsKeys.giveWaiting"),
  );
  yield* forkParked(Effect.sleep(TRY_AGAIN).pipe(Effect.andThen(giveWaiting), Effect.forever));

  return BeadsKeys.of({ keeperFolder, loginOf, fetch, awaitFrom, give, giveAll, receive });
});

export const layer = Layer.effect(BeadsKeys, make);
