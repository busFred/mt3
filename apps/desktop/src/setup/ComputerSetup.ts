import {
  type DesktopComputerSetup,
  type DesktopComputerSetupChange,
  type DesktopComputerSetupResult,
} from "@t3tools/contracts/computerSetup";
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { appImageSandbox, appImageSandboxCommand } from "@t3tools/shared/linuxAppImage";
import { BrowserHostCheck } from "@t3tools/shared/linuxBrowserHost";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import * as Config from "effect/Config";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopServiceConnection from "../backend/DesktopServiceConnection.ts";
import { parseServiceEnv, readServiceEnv, updateServiceEnv } from "../backend/DesktopServiceEnv.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import { probeRemoteFileManager } from "../shell/RemoteFolder.ts";
import * as DesktopTray from "../window/DesktopTray.ts";
import { linuxTrayHostAvailable } from "../window/LinuxTrayHost.ts";
import { EXIT_INSTALL_FAILED, LINUX_ELEVATED } from "./linuxScripts.ts";
import { changeStartAtSignIn, readStartAtSignIn } from "./StartAtSignIn.ts";
import {
  EXIT_PROMPT_CLOSED,
  type FirewallStep,
  WINDOWS_ASK_ARGUMENTS,
  windowsElevatedCommand,
  windowsElevatedText,
  windowsStateArguments,
} from "./windowsScripts.ts";

type Outcome = DesktopComputerSetupResult["outcome"];

const PKEXEC = "/usr/bin/pkexec";
const PKEXEC_DISMISSED = 126;
const PKEXEC_NOT_AUTHORIZED = 127;

const programEnvironment = Effect.map(HostProcess.Environment, (environment) => {
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = environment;
  return stripAppImageRuntimeEnv(env);
});

/** Runs a program and gives what it printed; null for one that is missing, slow or fails. */
const outputOf = Effect.fn("ComputerSetup.outputOf")(
  function* (command: string, args: ReadonlyArray<string>, _limit?: Duration.Input) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        env: yield* programEnvironment,
        extendEnv: false,
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [stdout, code] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
      { concurrency: "unbounded" },
    );
    return code === 0 ? stdout.trim() : null;
  },
  Effect.scoped,
  (effect, _command, _args, limit = "30 seconds") => Effect.timeout(effect, limit),
  Effect.catchCause(() => Effect.succeed(null)),
);

const exitCodeOf = Effect.fn("ComputerSetup.exitCodeOf")(
  function* (
    command: string,
    args: ReadonlyArray<string>,
    extraEnv: Readonly<Record<string, string>> = {},
  ) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.exitCode(
      ChildProcess.make(command, args, {
        env: { ...(yield* programEnvironment), ...extraEnv },
        extendEnv: false,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
  },
  // A package can take minutes, and so can the user at the prompt.
  Effect.timeout("20 minutes"),
  Effect.catchCause(() => Effect.succeed(1)),
);

const outcomeOf = (code: number): Outcome => {
  switch (code) {
    case 0:
      return "done";
    case EXIT_INSTALL_FAILED:
      return "install-failed";
    case PKEXEC_DISMISSED:
    case EXIT_PROMPT_CLOSED:
      return "cancelled";
    case PKEXEC_NOT_AUTHORIZED:
      return "not-allowed";
    default:
      return "failed";
  }
};

const runWithPkexec = (args: ReadonlyArray<string>) =>
  exitCodeOf(PKEXEC, ["--disable-internal-agent", ...args]).pipe(Effect.map(outcomeOf));

const runWithUac = Effect.fn("ComputerSetup.runWithUac")(
  function* (step: FirewallStep) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const shell = windowsPowerShellPath(yield* HostProcess.Environment);
    const file = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "t3-setup-" }), "setup.txt");
    const text = windowsElevatedText(step);
    yield* fs.writeFileString(file, text);
    const command = windowsElevatedCommand(shell, file, text);
    if (command === null) return "failed" satisfies Outcome;
    const code = yield* exitCodeOf(shell, WINDOWS_ASK_ARGUMENTS, {
      T3_SETUP_SHELL: shell,
      T3_SETUP_COMMAND: command,
    });
    return outcomeOf(code);
  },
  Effect.scoped,
  Effect.orElseSucceed((): Outcome => "failed"),
);

/**
 * The background service of this app's own data. `idle` is installed and does not start by itself;
 * `elsewhere` serves other data, so it is not ours to change.
 */
const readService = Effect.gen(function* () {
  const status = yield* DesktopServiceConnection.runBundledCli("status", [
    "service",
    "status",
    "--json",
  ]).pipe(
    Effect.flatMap(DesktopServiceConnection.decodeServiceStatus),
    Effect.timeout("30 seconds"),
  );
  if (status.otherBaseDir !== undefined) return "elsewhere";
  if (!status.installed) return "absent";
  if (status.problems.includes("user-manager-unavailable")) return "unknown";
  // Just installed: the next start of the app enables it.
  const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
  if (settings.startsServiceOnce) return "ready";
  return status.problems.includes("service-disabled") ? "idle" : "ready";
}).pipe(Effect.orElseSucceed(() => "unknown" as const));

type ServiceState = Effect.Success<typeof readService>;

const serviceRow = (
  state: ServiceState,
  system: DesktopComputerSetup["system"],
): DesktopComputerSetup["service"] => {
  switch (state) {
    case "elsewhere":
      return null;
    case "unknown":
      return "unknown";
    case "idle":
      // Elsewhere `t3 service stop` is what does this: it is still set up, and not in use. On Linux
      // the switch turns such a service on again.
      return system !== "linux";
    default:
      return state === "ready";
  }
};

const decodeBrowserHost = Schema.decodeEffect(BrowserHostCheck);
const readAgentBrowser = DesktopServiceConnection.runBundledCli("status", [
  "browser",
  "setup",
  "--check",
]).pipe(
  Effect.flatMap(decodeBrowserHost),
  Effect.timeout("30 seconds"),
  Effect.map(({ browser, profile, libraries, fonts }) =>
    profile === true || libraries || fonts
      ? false
      : profile === "unknown"
        ? "unknown"
        : browser
          ? "not-yet"
          : true,
  ),
  Effect.orElseSucceed(() => "unknown" as const),
);

const readLinger = Effect.fn("ComputerSetup.readLinger")(function* () {
  const user = String(yield* HostProcess.UserId);
  const linger = yield* outputOf("loginctl", ["show-user", user, "--property=Linger", "--value"]);
  return linger === "yes" ? true : linger === "no" ? false : "unknown";
});

const readAdded = Effect.gen(function* () {
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  return (yield* settings.get).computerSetupAdded;
});

/** The server the app uses now. After "Use the app's own server this time" that is not the service. */
const readRunning = Effect.gen(function* () {
  const exposure = yield* DesktopServerExposure.DesktopServerExposure;
  const { localBackendAttachment } = yield* DesktopState.DesktopState;
  const attachment = Option.getOrNull(yield* Ref.get(localBackendAttachment));
  const { mode, ...tailscale } = yield* exposure.getState;
  if (attachment === null)
    return {
      ...tailscale,
      server: "app" as const,
      mode,
      port: (yield* exposure.backendConfig).port,
    };
  const owner = Option.getOrElse(yield* attachment.readOwner, () => attachment.owner);
  return {
    ...tailscale,
    server: owner.serviceManaged === true ? ("service" as const) : ("other" as const),
    mode: DesktopServerExposure.serviceExposureMode(owner),
    port: owner.port,
  };
});

/** Whether the service's own settings let the network in. Null where they do not say. */
const readServiceNetwork = Effect.fn("ComputerSetup.readServiceNetwork")(
  function* (service: ServiceState) {
    const env = yield* readServiceEnv();
    if (env.T3CODE_HOST !== undefined)
      return (
        DesktopServerExposure.serviceExposureMode({ host: env.T3CODE_HOST }) ===
        "network-accessible"
      );
    const lan = yield* parseServiceEnv(env, Config.Boolean("T3CODE_LAN").pipe(Config.option));
    // One that is there and names nothing listens, as before the setting existed.
    return Option.getOrElse(lan, () => (service === "absent" ? null : true));
  },
  Effect.orElseSucceed(() => null),
);

const readSandbox = Effect.fn("ComputerSetup.readSandbox")(function* () {
  const image = (yield* HostProcess.Environment).APPIMAGE;
  return image ? yield* appImageSandbox(image) : null;
});

const readLinux = Effect.fn("ComputerSetup.readLinux")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const has = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  const read = {
    hasSystemd: has("/run/systemd/system"),
    service: readService,
    linger: readLinger(),
    agentBrowser: readAgentBrowser,
    sandbox: readSandbox(),
    canAsk: has(PKEXEC),
    running: readRunning,
    signIn: readStartAtSignIn,
    hasTray: linuxTrayHostAvailable,
    release: fs.readFileString("/etc/os-release").pipe(Effect.orElseSucceed(() => "")),
  };
  const found = yield* Effect.all(read, { concurrency: "unbounded" });
  const service = found.hasSystemd ? serviceRow(found.service, "linux") : null;
  return {
    system: "linux",
    systemName: /^NAME="?([^"\n]{1,60})"?$/m.exec(found.release)?.[1] ?? "Linux",
    canAsk: found.canAsk,
    signIn: found.signIn,
    hasTray: found.hasTray,
    // Without a service nothing of T3 Code goes on, and without lingering it ends with the session.
    background:
      service === true && found.linger !== true
        ? found.linger
        : service === false && found.linger === "unknown"
          ? "unknown"
          : service,
    added: yield* readAdded,
    service,
    server: found.running.server,
    serviceNetwork: yield* readServiceNetwork(found.service),
    firewall: null,
    agentBrowser: found.agentBrowser,
    sandbox: found.sandbox,
  } satisfies DesktopComputerSetup;
});

const WindowsState = Schema.fromJsonString(
  Schema.Struct({
    systemName: Schema.String,
    // `moved`: our rule is there, and for the program in `madeFor`.
    firewall: Schema.Literals(["off", "on", "overruled", "public", "before", "moved", "unknown"]),
    madeFor: Schema.String,
  }),
);
const decodeWindowsState = Schema.decodeEffect(WindowsState);

/** Windows took over 20 seconds for it on a slow computer, so this leaves room. */
const FIREWALL_READ_LIMIT = "2 minutes";

/** The programs other devices can reach. One that T3 Code did not start is not ours to open up. */
const networkPrograms = Effect.gen(function* () {
  const path = yield* Path.Path;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return {
    service: path.join(environment.baseDir, "runtime", "current", "t3.exe"),
    app: yield* HostProcess.ExecutablePath,
    other: "",
  };
});

const isSameProgram = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

const readWindows = Effect.fn("ComputerSetup.readWindows")(function* (readsFirewall: boolean) {
  const running = yield* readRunning;
  const found = yield* readService;
  const service = serviceRow(found, "windows");
  const programs = yield* networkPrograms;
  const unread = { systemName: "", firewall: "unknown" as const, madeFor: "" };
  const state = readsFirewall
    ? yield* outputOf(
        windowsPowerShellPath(yield* HostProcess.Environment),
        windowsStateArguments({
          program: programs[running.server],
          port: running.port,
        }),
        FIREWALL_READ_LIMIT,
      ).pipe(
        Effect.flatMap((json) => decodeWindowsState(json ?? "")),
        Effect.orElseSucceed(() => unread),
      )
    : unread;
  return {
    system: "windows",
    systemName: state.systemName.replace(/^Microsoft /, "").slice(0, 60) || "Windows",
    canAsk: true,
    signIn: yield* readStartAtSignIn,
    hasTray: true,
    background: service,
    added: yield* readAdded,
    service,
    server: running.server,
    serviceNetwork: yield* readServiceNetwork(found),
    firewall:
      state.firewall !== "moved"
        ? running.server === "other"
          ? null
          : state.firewall
        : isSameProgram(state.madeFor, programs.app)
          ? "for-app"
          : isSameProgram(state.madeFor, programs.service)
            ? "for-service"
            : "for-other",
    agentBrowser: null,
    sandbox: null,
  } satisfies DesktopComputerSetup;
});

/** What is there now, read back from the system each time. Without the firewall, that is `unknown`. */
export const readComputerSetup = Effect.fn("ComputerSetup.read")(function* (readsFirewall = true) {
  switch (yield* HostProcess.Platform) {
    case "win32":
      return yield* readWindows(readsFirewall);
    case "linux":
      return yield* readLinux();
    default: {
      const found = yield* readService;
      const service = serviceRow(found, "mac");
      return {
        system: "mac",
        systemName: "macOS",
        canAsk: false,
        signIn: null,
        hasTray: false,
        background: service,
        added: yield* readAdded,
        service,
        server: (yield* readRunning).server,
        serviceNetwork: yield* readServiceNetwork(found),
        firewall: null,
        agentBrowser: null,
        sandbox: null,
      } satisfies DesktopComputerSetup;
    }
  }
});

/** Puts the service in place; the app starts it when it comes back, after its own server ended. */
const installService = Effect.gen(function* () {
  yield* DesktopServiceConnection.runBundledCli("update", ["service", "install", "--no-start"]);
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  yield* settings.rememberServiceConnection;
  yield* settings.setStartsServiceOnce(true);
});

const setLinger = Effect.fn("ComputerSetup.setLinger")(function* (on: boolean) {
  const user = String(yield* HostProcess.UserId);
  return (yield* exitCodeOf("loginctl", [on ? "enable-linger" : "disable-linger", user])) === 0;
});

/** The port the service takes where nothing names one, as the app does. */
const DEFAULT_PORT = 3773;

/**
 * How the network reaches the app now, for a service that has no settings of its own yet: paired
 * devices find it as before. What `service.env` names already is the user's and stays.
 */
const networkForService = Effect.fn("ComputerSetup.networkForService")(function* (
  written: Readonly<Record<string, string>>,
) {
  const env = yield* readServiceEnv();
  const now = yield* readRunning;
  const isNew = (key: string) => env[key] === undefined || env[key] === written[key];
  return {
    ...(isNew("T3CODE_LAN") && isNew("T3CODE_HOST")
      ? { T3CODE_LAN: String(now.mode === "network-accessible") }
      : {}),
    ...(isNew("T3CODE_PORT") && now.port > 0 && now.port !== DEFAULT_PORT
      ? { T3CODE_PORT: String(now.port) }
      : {}),
    ...(isNew("T3CODE_TAILSCALE_SERVE")
      ? {
          T3CODE_TAILSCALE_SERVE: String(now.tailscaleServeEnabled),
          ...(isNew("T3CODE_TAILSCALE_SERVE_PORT") && now.tailscaleServeEnabled
            ? { T3CODE_TAILSCALE_SERVE_PORT: String(now.tailscaleServePort) }
            : {}),
        }
      : {}),
  };
});

/** Adds what is missing, or takes back what it added. What was there before is not its own. */
const changeBackground = Effect.fn("ComputerSetup.changeBackground")(function* (
  before: DesktopComputerSetup,
  on: boolean,
) {
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const added = new Set(before.added);
  const note = () => settings.setComputerSetupAdded([...added]);
  const forgetNetwork = Effect.gen(function* () {
    const { computerSetupEnv: written } = yield* settings.get;
    if (Object.keys(written).length === 0) return;
    const env = yield* readServiceEnv();
    const names = Object.keys(written).filter((name) => env[name] === written[name]);
    yield* updateServiceEnv(Object.fromEntries(names.map((name) => [name, undefined])));
    yield* settings.setComputerSetupEnv({});
  });
  if (!on) {
    // First, as the app starts again without the service, and nothing said here would be seen.
    if (added.has("linger")) {
      if (!(yield* setLinger(false))) return "failed" satisfies Outcome;
      added.delete("linger");
      yield* note();
    }
    if (added.has("service")) {
      yield* DesktopServiceConnection.runBundledCli("update", ["service", "uninstall"]);
      yield* settings.setStartsServiceOnce(false);
      added.delete("service");
      yield* note();
      yield* forgetNetwork;
    }
    return "done" satisfies Outcome;
  }
  const service = yield* readService;
  // It was read a moment ago. Without an answer now, nothing says what an install would change.
  if (service === "unknown" || service === "elsewhere") return "failed" satisfies Outcome;
  const addsLinger = before.system === "linux" && (yield* readLinger()) === false;
  if (addsLinger) {
    // `loginctl` shows the system's own prompt itself, where one is needed. Its exit code does not
    // tell a closed prompt from a refusal, so the page says something in both cases.
    if (!(yield* setLinger(true))) return "not-allowed" satisfies Outcome;
    added.add("linger");
    yield* note();
  }
  if (service === "ready") return "done" satisfies Outcome;
  const installed = yield* Effect.gen(function* () {
    if (service === "absent") {
      const { computerSetupEnv: written } = yield* settings.get;
      const network = yield* networkForService(written);
      yield* settings.setComputerSetupEnv({ ...written, ...network });
      yield* updateServiceEnv(network);
    }
    yield* installService;
  }).pipe(
    Effect.as(true),
    Effect.catch((cause) =>
      Effect.logWarning("Could not install the background service.", { cause }).pipe(
        Effect.as(false),
      ),
    ),
  );
  if (installed) {
    // One that was there and is only repaired stays when this is turned off.
    if (service === "absent") added.add("service");
    yield* note();
    return "done" satisfies Outcome;
  }
  if (service === "absent") yield* forgetNetwork;
  if (!addsLinger) return "failed" satisfies Outcome;
  if (!(yield* setLinger(false))) return "linger-left-on" satisfies Outcome;
  added.delete("linger");
  yield* note();
  return "failed" satisfies Outcome;
});

const run = Effect.fn("ComputerSetup.run")(function* (
  change: DesktopComputerSetupChange,
  before: DesktopComputerSetup,
) {
  const isLinux = before.system === "linux";
  switch (change.step) {
    case "gvfs": {
      if (!isLinux) return "failed";
      const outcome = yield* runWithPkexec(LINUX_ELEVATED.gvfs);
      const isMissing = (yield* probeRemoteFileManager) === "needs-gvfs";
      return outcome === "done" && isMissing ? "failed" : outcome;
    }
    case "agent-browser":
      return isLinux ? yield* runWithPkexec(LINUX_ELEVATED.agentBrowser) : "failed";
    case "sandbox": {
      const image = (yield* HostProcess.Environment).APPIMAGE;
      if (!isLinux || !image || typeof before.sandbox !== "boolean") return "failed";
      // One that was there before is not this page's to remove.
      if (!change.on && !before.added.includes("sandbox")) return "failed";
      if (change.on && before.sandbox) return "done";
      const outcome = yield* runWithPkexec(yield* appImageSandboxCommand(image, change.on));
      if (outcome !== "done") return outcome;
      const settings = yield* DesktopAppSettings.DesktopAppSettings;
      const rest = before.added.filter((part) => part !== "sandbox");
      yield* settings.setComputerSetupAdded(change.on ? [...rest, "sandbox"] : rest);
      return outcome;
    }
    case "firewall":
      if (before.system !== "windows") return "failed";
      if (change.on && before.server === "other") return "failed";
      return yield* runWithUac({
        on: change.on,
        program: (yield* networkPrograms)[before.server],
      });
    case "signIn":
      if (typeof before.signIn !== "boolean") return "failed";
      yield* changeStartAtSignIn(change.on);
      // Closing the window would otherwise end what started without one.
      if (change.on) yield* (yield* DesktopTray.DesktopTray).keepRunning;
      return "done";
    case "background":
      return typeof before.background !== "boolean"
        ? "failed"
        : yield* changeBackground(before, change.on);
  }
});

/** Whether it is now as asked. Null where the system does not say. */
const isAsAsked = (change: DesktopComputerSetupChange, setup: DesktopComputerSetup) => {
  switch (change.step) {
    case "gvfs":
      return true;
    case "agent-browser":
      return setup.agentBrowser === "unknown" ? null : setup.agentBrowser !== false;
    case "firewall": {
      const { firewall } = setup;
      if (firewall === "unknown") return null;
      // A rule can be there and not help. The page says that.
      if (change.on) return ["on", "overruled", "public"].includes(firewall ?? "");
      return firewall === null || firewall === "off" || firewall === "before";
    }
    default:
      return setup[change.step] === "unknown" ? null : setup[change.step] === change.on;
  }
};

const oneAtATime = Semaphore.makeUnsafe(1);

/** Changes one thing. What the system then says decides whether it worked. */
export const changeComputerSetup = Effect.fn("ComputerSetup.change")(function* (
  change: DesktopComputerSetupChange,
) {
  // Windows is slow to say what its firewall does, and no step needs that first: the page has read
  // it and shows no switch where it did not work.
  const before = yield* readComputerSetup(false);
  const outcome: Outcome = yield* run(change, before).pipe(
    Effect.tapError((cause) => Effect.logWarning("Computer setup failed.", { cause })),
    Effect.orElseSucceed(() => "failed" as const),
  );
  const setup = yield* readComputerSetup();
  const asAsked = isAsAsked(change, setup);
  const result = {
    outcome: outcome !== "done" || asAsked ? outcome : asAsked === null ? "unchecked" : "failed",
    setup,
  } satisfies DesktopComputerSetupResult;
  // The app's own server and the background service cannot use the same data at once, so the app
  // starts again when one takes over from the other.
  const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
  const handsOver =
    change.step === "background" &&
    (settings.startsServiceOnce ||
      // The app's own server goes on when a service it does not use now is taken away.
      (before.server === "service" && before.service === true && setup.service === false));
  return { result, handsOver };
}, oneAtATime.withPermits(1));
