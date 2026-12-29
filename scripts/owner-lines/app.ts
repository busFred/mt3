/// <reference lib="dom" />
// Starts the built desktop app on a filled home of its own and drives it like a person. Every line
// of the owner gets one of these; see check-owner-lines.ts.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Net from "@t3tools/shared/Net";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { chromium, type Page } from "playwright-core";

import { run } from "../scenarios/shell.ts";

export class OwnerLinesError extends Schema.TaggedError<OwnerLinesError>()("OwnerLinesError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/** Turns a promise of the browser driver into an effect with a short message. */
export const driven = <A>(what: string, evaluate: () => Promise<A>) =>
  Effect.tryPromise({
    try: evaluate,
    catch: (cause) =>
      new OwnerLinesError({
        message: `${what}: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  });

export const WINDOW = { width: 1480, height: 920 };
export const SMALL_WINDOW = { width: 700, height: 500 };

/**
 * The environment of the app and its server: a home of their own, no desktop session of the person
 * at the machine, and nothing that tells which machine this is.
 */
export const cleanEnvironment = Effect.fn("ownerLines.cleanEnvironment")(function* (home: string) {
  const path = yield* Path.Path;
  const host = yield* HostProcess.Environment;
  const kept = Object.fromEntries(
    Object.entries(host).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !/^(T3|WAYLAND|CLAUDE|ANTHROPIC|CODEX|OPENAI|VITE_|NODE_|APPIMAGE|APPDIR|SSH_|GNOME_|ELECTRON_)/.test(
          entry[0],
        ),
    ),
  );
  return {
    ...kept,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_RUNTIME_DIR: path.join(home, "run"),
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(home, "run/no-bus")}`,
    NO_AT_BRIDGE: "1",
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_DISABLE_AUTO_UPDATE: "true",
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_ENVIRONMENT_MACHINE_KIND: "laptop",
  } satisfies Record<string, string>;
});

/** Runs a program until the scope closes and hands over each line it prints. */
const startProgram = Effect.fn("ownerLines.startProgram")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly onLine: (line: string) => Effect.Effect<void>;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(input.command, [...input.args], {
      env: input.env,
      extendEnv: false,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // The app gives its server several seconds to end, more on a busy computer. An app that is
      // killed earlier leaves its server running.
      forceKillAfter: Duration.seconds(30),
    }),
  );
  yield* Effect.forEach(
    [child.stdout, child.stderr],
    (stream) =>
      stream.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach(input.onLine),
        Effect.ignore,
        Effect.forkScoped,
      ),
    { discard: true },
  );
  return child;
});

/** A screen nobody sees, so the check never opens a window in front of the person at the machine. */
const startScreen = Effect.fn("ownerLines.startScreen")(function* (
  env: Readonly<Record<string, string>>,
) {
  const display = yield* Deferred.make<string>();
  yield* startProgram({
    command: "Xvfb",
    args: ["-displayfd", "1", "-screen", "0", "1700x1500x24", "-nolisten", "tcp"],
    env,
    onLine: (line) =>
      /^\d+$/.test(line.trim())
        ? Effect.asVoid(Deferred.succeed(display, `:${line.trim()}`))
        : Effect.void,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new OwnerLinesError({ message: "Xvfb is missing. Install it (package xvfb).", cause }),
    ),
  );
  return yield* Deferred.await(display).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(15),
      orElse: () => Effect.fail(new OwnerLinesError({ message: "Xvfb did not start." })),
    }),
  );
});

export interface StartedApp {
  readonly main: Page;
  /** Every window that is open now, the main one first. */
  readonly pages: () => ReadonlyArray<Page>;
  readonly log: Effect.Effect<string>;
  /** Runs code in the app's main process, where `electron` is Electron itself. */
  readonly inMain: (code: string) => Promise<unknown>;
}

const MainReply = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      result: Schema.optional(Schema.Struct({ value: Schema.optional(Schema.Unknown) })),
      exceptionDetails: Schema.optional(Schema.Unknown),
    }),
  }),
);
const decodeMainReply = Schema.decodeUnknownSync(MainReply);

const runInMain = (address: string) => async (code: string) => {
  const socket = new WebSocket(address);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("no way in")), { once: true });
    });
    const reply = new Promise<string>((resolve, reject) => {
      socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true });
      socket.addEventListener("close", () => reject(new Error("the app closed")), { once: true });
    });
    socket.send(
      JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: {
          expression: `(() => { const electron = process.mainModule.require("electron"); ${code} })()`,
          returnByValue: true,
          awaitPromise: true,
        },
      }),
    );
    const { result } = decodeMainReply(await reply);
    if (result.exceptionDetails !== undefined)
      throw new Error(`the app's main process: ${JSON.stringify(result.exceptionDetails)}`);
    return result.result?.value;
  } finally {
    socket.close();
  }
};

/** Another machine of the same person: a server alone, and the key the app signs in to it with. */
export const startMachine = Effect.fn("ownerLines.startMachine")(function* (input: {
  readonly repository: string;
  readonly home: string;
}) {
  const path = yield* Path.Path;
  const node = yield* HostProcess.ExecutablePath;
  const net = yield* Net.NetService;
  const port = yield* net.reserveLoopbackPort();
  const env = {
    ...(yield* cleanEnvironment(input.home)),
    T3CODE_ENVIRONMENT_LABEL: "Lab computer",
    T3CODE_ENVIRONMENT_MACHINE_KIND: "server",
  };
  const program = path.join(input.repository, "apps/server/dist/bin.mjs");
  const data = path.join(input.home, "t3");
  const url = `http://127.0.0.1:${port}`;
  const ready = yield* Deferred.make<void>();
  yield* startProgram({
    command: node,
    args: [
      program,
      "serve",
      "--no-browser",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--base-dir",
      data,
    ],
    env,
    onLine: (line) =>
      line.includes(String(port)) ? Effect.asVoid(Deferred.succeed(ready, undefined)) : Effect.void,
  });
  yield* Deferred.await(ready).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(30),
      orElse: () =>
        Effect.fail(new OwnerLinesError({ message: "The second machine did not start." })),
    }),
  );
  const { stdout } = yield* run(
    node,
    [
      program,
      "auth",
      "session",
      "issue",
      "--base-dir",
      data,
      "--token-only",
      "--label",
      "Workstation",
    ],
    { env, cwd: input.repository },
  );
  return { url, token: stdout.trim() };
});

const ServerState = Schema.fromJsonString(Schema.Struct({ pid: Schema.Number }));

/**
 * Waits at the end until the app's server is gone too. One that still runs while its home is
 * deleted loses its settings, falls back to the usual ones and starts the real agents.
 */
const outliveServer = Effect.fn("ownerLines.outliveServer")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const server = yield* Ref.make<number | null>(null);
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const pid = yield* Ref.get(server);
      if (pid !== null && (yield* fs.exists(`/proc/${pid}`)))
        return yield* new OwnerLinesError({ message: `The app's server ${pid} still runs.` });
    }).pipe(
      Effect.retry({ times: 120, schedule: Schedule.spaced("250 millis") }),
      Effect.catch((error) => Effect.logWarning(error.message)),
    ),
  );
  return fs.readFileString(path.join(home, "t3/userdata/server-runtime.json")).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(ServerState)),
    Effect.flatMap(({ pid }) => Ref.set(server, pid)),
    Effect.ignore,
  );
});

const isMainWindow = (page: Page) => {
  const url = page.url();
  return url.startsWith("t3code") && !/#\/(settings|tray)-window/.test(url);
};

export const startApp = Effect.fn("ownerLines.startApp")(function* (input: {
  readonly repository: string;
  readonly home: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const net = yield* Net.NetService;
  const base = {
    ...(yield* cleanEnvironment(input.home)),
    T3CODE_HOME: path.join(input.home, "t3"),
    T3CODE_ENVIRONMENT_LABEL: "Workstation",
    // Apps that start at the same moment would all take the usual one.
    T3CODE_PORT: String(yield* net.reserveLoopbackPort()),
  };
  const isLinux = platform === "linux";
  const env = isLinux ? { ...base, DISPLAY: yield* startScreen(base) } : base;
  const desktop = path.join(input.repository, "apps/desktop");
  const electronDir = path.join(desktop, "node_modules/electron");
  const executable = path.join(
    electronDir,
    "dist",
    (yield* fs.readFileString(path.join(electronDir, "path.txt"))).trim(),
  );
  const noteServer = yield* outliveServer(input.home);
  const log = yield* Ref.make("");
  const endpoint = yield* Deferred.make<string, OwnerLinesError>();
  const inspector = yield* Deferred.make<string, OwnerLinesError>();
  const child = yield* startProgram({
    command: executable,
    args: [
      desktop,
      "--no-sandbox",
      "--remote-debugging-port=0",
      "--inspect=0",
      "--password-store=basic",
      ...(isLinux ? ["--ozone-platform=x11"] : []),
    ],
    env,
    onLine: Effect.fn("ownerLines.readLog")(function* (line: string) {
      yield* Ref.update(log, (text) => `${text}${line}\n`.slice(-200_000));
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(line)?.[1];
      if (found !== undefined) yield* Deferred.succeed(endpoint, found);
      const inside = /Debugger listening on (ws:\/\/\S+)/.exec(line)?.[1];
      if (inside !== undefined) yield* Deferred.succeed(inspector, inside);
    }),
  });
  yield* child.exitCode.pipe(
    Effect.ignore,
    Effect.andThen(
      Deferred.fail(endpoint, new OwnerLinesError({ message: "The app ended while it started." })),
    ),
    Effect.forkScoped,
  );
  const address = yield* Deferred.await(endpoint).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(40),
      orElse: () => Effect.fail(new OwnerLinesError({ message: "The app did not start." })),
    }),
    Effect.tapError(() =>
      Effect.flatMap(Ref.get(log), (text) => Effect.logError(text.slice(-2000))),
    ),
  );
  const browser = yield* Effect.acquireRelease(
    driven("connect to the app", () => chromium.connectOverCDP(address)),
    (opened) => driven("leave the app", () => opened.close()).pipe(Effect.ignore),
  );
  const context = browser.contexts()[0];
  if (context === undefined) return yield* new OwnerLinesError({ message: "The app has no page." });
  const main = yield* driven(
    "wait for the main window",
    async () =>
      context.pages().find(isMainWindow) ??
      context.waitForEvent("page", { predicate: isMainWindow, timeout: 40_000 }),
  );
  const inMain = runInMain(yield* Deferred.await(inspector));
  yield* Effect.addFinalizer(() =>
    noteServer.pipe(
      // The app's own way out ends its server too; a signal can leave both hanging.
      Effect.andThen(
        driven("quit the app", () => inMain("setTimeout(() => electron.app.quit(), 50);")),
      ),
      Effect.andThen(child.exitCode),
      Effect.timeout(Duration.seconds(20)),
      Effect.ignore,
    ),
  );
  // The computer that builds a release does other work at the same time.
  context.setDefaultTimeout(20_000);
  return {
    main,
    pages: () => [main, ...context.pages().filter((page) => page !== main)],
    log: Ref.get(log),
    inMain,
  } satisfies StartedApp;
});
