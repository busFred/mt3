// oxlint-disable effecttsgo/node-builtin-import -- Effect has no name lookup, file address or free space.
/** The one server for notes that mt3 runs on this machine, as its child. */
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeFSP from "node:fs/promises";
import * as NodeURL from "node:url";

import {
  type BeadsChangeServerInput,
  BeadsError,
  type BeadsRunServerInput,
  BeadsServerCopies,
  BeadsServerReach,
  type BeadsServerState,
} from "@t3tools/contracts/beads";
import { PortSchema } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { RotatingFileSink } from "@t3tools/shared/logging";
import { readTailscaleStatus } from "@t3tools/tailscale";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { shownOutput } from "../agentFiles/runCommand.ts";
import * as ServerConfig from "../config.ts";
import { forkParked, withoutParentSpan } from "../serverActivation.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsSecrets from "./BeadsSecrets.ts";
import * as Dolt from "./Dolt.ts";
import type { Report } from "./parts.ts";
import { letMainCopy, withoutRules } from "./serverRules.ts";

const Saved = Schema.Struct({
  name: Schema.String,
  port: PortSchema,
  reach: BeadsServerReach,
  copies: BeadsServerCopies,
  /** False once the user removed it. Its notes stay, for when they run it again. */
  isOn: Schema.Boolean,
});
type Saved = typeof Saved.Type;
const SavedJson = Schema.fromJsonString(Saved);
const decodeSaved = Schema.decodeEffect(SavedJson);
const encodeSaved = Schema.encodeEffect(SavedJson);

interface Address {
  /** What it listens on. */
  readonly ip: string;
  /** What others call it. */
  readonly host: string;
}

export class DoltServer extends Context.Service<
  DoltServer,
  {
    /** Null unless the user runs one here. */
    readonly settings: Effect.Effect<Saved | null>;
    readonly run: (
      input: BeadsRunServerInput,
      report: Report,
    ) => Effect.Effect<Address, BeadsError>;
    readonly change: (
      input: Omit<BeadsChangeServerInput, "serverId">,
    ) => Effect.Effect<Saved & Address, BeadsError>;
    /** Stops it. Its notes and its main key stay. */
    readonly remove: Effect.Effect<void, BeadsError>;
    readonly admin: Effect.Effect<Dolt.DoltLogin, BeadsError>;
    readonly databaseBytes: (database: string) => Effect.Effect<number>;
    readonly bytes: Effect.Effect<number>;
    readonly copies: Effect.Effect<BeadsServerState["copies"]>;
  }
>()("t3/beads/DoltServer") {}

const ADMIN = "root";
/** Of the server mt3 runs here. */
const OWN_SERVER_SECRET = "beads-own-server";

const READY_TIMEOUT = Duration.minutes(1);
const STABLE_MS = 30_000;
const FIRST_WAIT = Duration.seconds(2);
const LONGEST_WAIT = Duration.minutes(1);
const LOOK_FOR_COPIES = Duration.hours(1);
const COPIES_KEPT = 2;
const COPY_EVERY = { daily: Duration.days(1), weekly: Duration.days(7) } as const;
/** `2027-01-31T10-20-30`, so their names sort by age. */
const COPY_NAME = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)$/;

const failed = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });

const make = Effect.gen(function* () {
  const dolt = yield* Dolt.Dolt;
  const books = yield* BeadsBooks.BeadsBooks;
  const secrets = yield* BeadsSecrets.BeadsSecrets;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const config = yield* ServerConfig.ServerConfig;
  const host = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const scope = yield* Effect.scope;
  const root = path.join(config.stateDir, "beads-server");
  const data = path.join(root, "data");
  const copiesFolder = path.join(root, "copies");
  const savedPath = path.join(root, "server.json");
  const changing = yield* Semaphore.make(1);
  const copyNow = yield* Queue.sliding<void>(1);
  let current: Fiber.Fiber<unknown> | null = null;
  let address: Address | null = null;
  let problem = "It is starting.";

  const settings: DoltServer["Service"]["settings"] = fs.readFileString(savedPath).pipe(
    Effect.flatMap(decodeSaved),
    Effect.map((saved) => (saved.isOn ? saved : null)),
    Effect.orElseSucceed(() => null),
  );
  const save = (saved: Saved) =>
    encodeSaved(saved).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: savedPath, contents })),
      Effect.provideContext(host),
      Effect.mapError(() => failed("The server's settings could not be saved.")),
    );

  const findAddress = Effect.fn("DoltServer.findAddress")(function* (reach: BeadsServerReach) {
    if (reach === "machine") return { ip: "127.0.0.1", host: "127.0.0.1" } satisfies Address;
    const status = yield* readTailscaleStatus.pipe(
      Effect.provideContext(host),
      Effect.orElseSucceed(() => null),
    );
    const ip = status?.tailnetIpv4Addresses[0];
    if (status === null || ip === undefined || status.running === false) {
      return yield* failed(
        "This machine has no address in your private network: Tailscale does not run here.",
        "unreachable",
      );
    }
    const name = status.magicDnsName;
    // A network can have its names switched off.
    const isKnown =
      name !== null &&
      (yield* Effect.tryPromise({
        try: () => NodeDnsPromises.lookup(name, { all: true }),
        catch: () => failed("The name is not known."),
      }).pipe(
        Effect.timeout("3 seconds"),
        Effect.map((found) => found.some((one) => one.address === ip)),
        Effect.orElseSucceed(() => false),
      ));
    return { ip, host: isKnown ? name : ip } satisfies Address;
  });

  const loginAt = (ip: string, port: number) =>
    Effect.map(secrets.getOrMake(OWN_SERVER_SECRET, ADMIN), ({ user, key }) => ({
      host: ip,
      port,
      user,
      key,
    }));
  const answers = (login: Dolt.DoltLogin) =>
    dolt.ask(login, ["SELECT 1"], { timeout: "3 seconds" }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  /**
   * When mt3 itself was killed its server goes on and holds the data. It is stopped only if it takes
   * this machine's own key: the number in Dolt's file alone could be any program's by now.
   */
  const stopLeftOver = Effect.fn("DoltServer.stopLeftOver")(function* (ip: string) {
    const info = yield* fs
      .readFileString(path.join(data, ".dolt", "sql-server.info"))
      .pipe(Effect.orElseSucceed(() => ""));
    const [, pid, port] = /^(\d+):(\d+):/.exec(info) ?? [];
    if (pid === undefined || port === undefined) return;
    const login = yield* loginAt(ip, Number(port));
    if (!(yield* answers(login))) return;
    yield* Effect.logInfo("Stopping the notes server that an earlier mt3 left behind", { pid });
    yield* Effect.try({
      try: () => process.kill(Number(pid), "SIGTERM"),
      catch: () => failed("It ended meanwhile."),
    }).pipe(Effect.ignore);
    yield* answers(login).pipe(
      Effect.repeat({
        while: (isUp) => isUp,
        schedule: Schedule.spaced("250 millis"),
        times: 40,
      }),
    );
  });

  const writeConfig = (saved: Saved, ip: string, configPath: string) =>
    writeFileStringAtomically({
      filePath: configPath,
      // A text in JSON is one in YAML too.
      contents: `# Written by mt3 at every start.
log_level: warning
max_logged_query_len: 1
behavior:
  auto_gc_behavior:
    enable: true
listener:
  host: ${JSON.stringify(ip)}
  port: ${saved.port}
  max_connections: 200
data_dir: ${JSON.stringify(data)}
system_variables:
  secure_file_priv: ${JSON.stringify(path.join(root, "no-files"))}
`,
    });

  /** Runs it once: returns when it ended after it had answered, and fails when it never did. */
  const serve = Effect.fnUntraced(
    function* (saved: Saved, ready: (address: Address) => Effect.Effect<void>) {
      const program = yield* dolt.install(() => Effect.void);
      const found = yield* findAddress(saved.reach);
      yield* fs.makeDirectory(data, { recursive: true, mode: 0o700 });
      yield* stopLeftOver(found.ip);
      const configPath = path.join(root, "server.yaml");
      yield* writeConfig(saved, found.ip, configPath);
      const login = yield* loginAt(found.ip, saved.port);
      const log = new RotatingFileSink({
        filePath: path.join(config.logsDir, "beads-server.log"),
        maxBytes: 1024 * 1024,
        maxFiles: 2,
      });
      let last = "";
      const child = yield* spawner.spawn(
        ChildProcess.make(program, ["sql-server", "--config", configPath], {
          cwd: data,
          env: {
            ...(yield* dolt.environment),
            // Else it waits for a quiet moment that a busy machine never has.
            DOLT_GC_SCHEDULER: "NONE",
            // Counts only at the very first start. Without it that start makes a login without a key.
            DOLT_ROOT_PASSWORD: Redacted.value(login.key),
            DOLT_ROOT_HOST: "%",
          },
          extendEnv: false,
          stdin: "ignore",
          forceKillAfter: "10 seconds",
        }),
      );
      yield* child.all.pipe(
        Stream.decodeText(),
        Stream.runForEach((text) =>
          Effect.sync(() => {
            last = `${last}${text}`.slice(-2_000);
            log.write(text);
          }),
        ),
        Effect.ignore,
        Effect.forkScoped,
      );
      const ended = Effect.exit(child.exitCode);
      const isUp = yield* answers(login).pipe(
        Effect.repeat({ until: (isUp) => isUp, schedule: Schedule.spaced("300 millis") }),
        Effect.timeoutOrElse({ duration: READY_TIMEOUT, orElse: () => Effect.succeed(false) }),
        Effect.raceFirst(Effect.as(ended, false)),
      );
      if (!isUp) {
        const said = shownOutput(
          last
            .split("\n")
            .filter((line) => !/^Starting server|level=info/.test(line))
            .join("\n"),
        );
        return yield* failed(`The server did not start. ${said || "It does not say why."}`);
      }
      yield* ready(found);
      yield* ended;
      yield* Effect.logWarning("The notes server of this machine ended", {
        said: shownOutput(last),
      });
    },
    Effect.scoped,
    Effect.provideContext(host),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : failed("The server could not be started."),
    ),
  );

  const setAddress = (next: Address | null) =>
    Effect.sync(() => {
      address = next;
    }).pipe(Effect.andThen(books.changed));

  const keepUp = Effect.fnUntraced(function* (
    saved: Saved,
    first: Deferred.Deferred<Address, BeadsError>,
  ) {
    let wait = FIRST_WAIT;
    for (;;) {
      const startedAt = yield* Clock.currentTimeMillis;
      yield* serve(saved, (found) =>
        setAddress(found).pipe(Effect.andThen(Deferred.succeed(first, found))),
      ).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            problem = error.message;
            yield* Deferred.fail(first, error);
            yield* Effect.logWarning("The notes server of this machine does not run", {
              problem: error.message,
            });
          }),
        ),
        Effect.ensuring(setAddress(null)),
      );
      const wasStable = (yield* Clock.currentTimeMillis) - startedAt > STABLE_MS;
      wait = wasStable ? FIRST_WAIT : Duration.min(Duration.times(wait, 2), LONGEST_WAIT);
      yield* Effect.sleep(wait);
    }
  });

  const down = Effect.suspend(() => {
    const before = current;
    current = null;
    return before === null ? Effect.void : Effect.asVoid(Fiber.interrupt(before));
  });
  /** In place of the one that runs. Later ends are made good without anybody's asking. */
  const up = Effect.fn("DoltServer.up")(function* (saved: Saved) {
    yield* down;
    problem = "It is starting.";
    const first = yield* Deferred.make<Address, BeadsError>();
    current = yield* keepUp(saved, first).pipe(withoutParentSpan, Effect.forkIn(scope));
    return yield* Deferred.await(first);
  });

  const run: DoltServer["Service"]["run"] = Effect.fn("DoltServer.run")(
    function* ({ name, port, reach, copies }, report) {
      if ((yield* settings) !== null) {
        return yield* failed("This machine runs a server for notes already.", "exists");
      }
      yield* report("checking");
      yield* findAddress(reach);
      yield* dolt.install(report);
      yield* report("connecting");
      const saved: Saved = { name, port, reach, copies, isOn: true };
      const found = yield* up(saved).pipe(Effect.tapError(() => down));
      yield* save(saved).pipe(Effect.tapError(() => down));
      yield* Queue.offer(copyNow, undefined);
      return found;
    },
    Effect.uninterruptible,
    changing.withPermits(1),
  );

  const change: DoltServer["Service"]["change"] = Effect.fn("DoltServer.change")(
    function* (input) {
      const before = yield* settings;
      if (before === null) return yield* failed("This machine runs no server.", "not_found");
      const after: Saved = { ...before, ...input };
      const moves = after.port !== before.port || after.reach !== before.reach;
      const found =
        moves || address === null
          ? yield* up(after).pipe(Effect.tapError(() => Effect.forkIn(up(before), scope)))
          : address;
      yield* save(after);
      yield* Queue.offer(copyNow, undefined);
      return { ...after, ...found };
    },
    Effect.uninterruptible,
    changing.withPermits(1),
  );

  const remove: DoltServer["Service"]["remove"] = Effect.gen(function* () {
    const saved = yield* settings;
    if (saved === null) return;
    yield* save({ ...saved, isOn: false });
    yield* down;
  }).pipe(Effect.uninterruptible, changing.withPermits(1), Effect.withSpan("DoltServer.remove"));

  const admin: DoltServer["Service"]["admin"] = Effect.gen(function* () {
    const saved = yield* settings;
    if (saved === null) return yield* failed("This machine runs no server.", "not_found");
    if (address === null) {
      return yield* failed(`The server does not run right now. ${problem}`, "unreachable");
    }
    return yield* loginAt(address.ip, saved.port);
  });

  const bytesOf = Effect.fn("DoltServer.bytesOf")(function* (folder: string) {
    const names = yield* fs
      .readDirectory(folder, { recursive: true })
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    const sizes = yield* Effect.forEach(
      names,
      (name) =>
        fs.stat(path.join(folder, name)).pipe(
          Effect.map((info) => (info.type === "File" ? Number(info.size) : 0)),
          // Dolt tidies up meanwhile.
          Effect.orElseSucceed(() => 0),
        ),
      { concurrency: 16 },
    );
    return sizes.reduce((sum, size) => sum + size, 0);
  });
  const copyNames = fs.readDirectory(copiesFolder).pipe(
    Effect.map((names) => names.filter((name) => COPY_NAME.test(name)).sort()),
    Effect.orElseSucceed((): Array<string> => []),
  );

  const copyAll = Effect.fn("DoltServer.copyAll")(function* (now: DateTime.Utc) {
    const needed = 2 * (yield* bytesOf(data));
    yield* fs.makeDirectory(copiesFolder, { recursive: true, mode: 0o700 });
    const { bavail, bsize } = yield* Effect.tryPromise({
      try: () => NodeFSP.statfs(copiesFolder),
      catch: () => failed("The room on the disk could not be read."),
    });
    if (bavail * bsize < needed) {
      return yield* failed("There is too little room on the disk for a copy.");
    }
    const login = yield* admin;
    const [databases] = yield* dolt.ask(login, ["SHOW DATABASES"]);
    const draft = path.join(copiesFolder, "unfinished");
    yield* Effect.gen(function* () {
      yield* fs.remove(draft, { recursive: true, force: true });
      for (const { Database: database } of databases ?? []) {
        if (typeof database !== "string" || isOfDolt(database)) continue;
        const to = NodeURL.pathToFileURL(path.join(draft, database)).href;
        // Also of notes that were moved away and are only to read.
        yield* dolt.ask(login, [letMainCopy(database, login.user)]);
        yield* dolt
          .ask(login, [`CALL DOLT_BACKUP('sync-url', ${Dolt.quoted(to)})`], {
            database,
            timeout: "30 minutes",
          })
          .pipe(
            Effect.ensuring(Effect.ignore(dolt.ask(login, [withoutRules(database, login.user)]))),
          );
      }
      if (!(yield* fs.exists(draft))) return;
      const name = DateTime.formatIso(now).slice(0, 19).replaceAll(":", "-");
      yield* fs.rename(draft, path.join(copiesFolder, name));
    }).pipe(Effect.ensuring(Effect.ignore(fs.remove(draft, { recursive: true, force: true }))));
    for (const name of (yield* copyNames).slice(0, -COPIES_KEPT)) {
      yield* fs.remove(path.join(copiesFolder, name), { recursive: true });
    }
  });

  /** Only while the user wants copies. */
  const copyWhenDue = Effect.gen(function* () {
    const saved = yield* settings;
    if (saved === null || saved.copies === "none" || address === null) return;
    const now = yield* DateTime.now;
    const newest = (yield* copyNames).at(-1)?.replace(COPY_NAME, "$1T$2:$3:$4Z");
    const isDue =
      newest === undefined ||
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(DateTime.makeUnsafe(newest)) >=
        Duration.toMillis(COPY_EVERY[saved.copies]);
    if (isDue) yield* copyAll(now);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("The notes could not be copied", { cause })),
  );

  yield* forkParked(
    Effect.gen(function* () {
      const saved = yield* settings;
      if (saved !== null) yield* changing.withPermits(1)(up(saved)).pipe(Effect.ignore);
      return yield* copyWhenDue.pipe(
        Effect.andThen(Effect.timeoutOption(Queue.take(copyNow), LOOK_FOR_COPIES)),
        Effect.forever,
      );
    }),
  );

  return DoltServer.of({
    settings,
    run,
    change,
    remove,
    admin,
    bytes: bytesOf(data),
    databaseBytes: Effect.fn("DoltServer.databaseBytes")((database) =>
      bytesOf(path.join(data, database)),
    ),
    copies: Effect.gen(function* () {
      const bytes = yield* bytesOf(copiesFolder);
      const every = (yield* settings)?.copies ?? "none";
      return { every, folder: bytes > 0 || every !== "none" ? copiesFolder : null, bytes };
    }),
  });
});

/** Databases every server has for itself. */
export const isOfDolt = (database: string) =>
  /^(?:information_schema|performance_schema|mysql|sys|dolt_.*)$/i.test(database);

export const layer = Layer.effect(DoltServer, make);
