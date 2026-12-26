import {
  type DesktopComputerSetup,
  type DesktopComputerSetupChange,
  type DesktopComputerSetupResult,
  DesktopComputerSetupSchema,
} from "@t3tools/contracts/computerSetup";
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { appImageSandbox, appImageSandboxCommand } from "@t3tools/shared/linuxAppImage";
import { BrowserHostCheck } from "@t3tools/shared/linuxBrowserHost";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopServiceConnection from "../backend/DesktopServiceConnection.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import { probeRemoteFileManager } from "../shell/RemoteFolder.ts";
import { EXIT_INSTALL_FAILED, LINUX_ELEVATED } from "./linuxScripts.ts";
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
  function* (command: string, args: ReadonlyArray<string>) {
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
  Effect.timeout("30 seconds"),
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

const serviceRow = (state: ServiceState): DesktopComputerSetup["service"] => {
  switch (state) {
    case "elsewhere":
      return null;
    case "unknown":
      return "unknown";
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
    profile || libraries || fonts ? false : browser ? "not-yet" : true,
  ),
  Effect.orElseSucceed(() => "unknown" as const),
);

const readLinger = Effect.fn("ComputerSetup.readLinger")(function* () {
  const user = String(yield* HostProcess.UserId);
  const linger = yield* outputOf("loginctl", ["show-user", user, "--property=Linger", "--value"]);
  return linger === "yes" ? true : linger === "no" ? false : "unknown";
});

const readBackgroundAdded = Effect.gen(function* () {
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  return (yield* settings.get).backgroundAdded;
});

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
    release: fs.readFileString("/etc/os-release").pipe(Effect.orElseSucceed(() => "")),
  };
  const found = yield* Effect.all(read, { concurrency: "unbounded" });
  const service = found.hasSystemd ? serviceRow(found.service) : null;
  return {
    system: "linux",
    systemName: /^NAME="?([^"\n]{1,60})"?$/m.exec(found.release)?.[1] ?? "Linux",
    canAsk: found.canAsk,
    // Without a service nothing of T3 Code goes on, and without lingering it ends with the session.
    background:
      service === true && found.linger !== true
        ? found.linger
        : service === false && found.linger === "unknown"
          ? "unknown"
          : service,
    backgroundAdded: yield* readBackgroundAdded,
    service,
    firewall: null,
    agentBrowser: found.agentBrowser,
    sandbox: found.sandbox,
  } satisfies DesktopComputerSetup;
});

const WindowsState = Schema.fromJsonString(
  Schema.Struct({
    systemName: Schema.String,
    firewall: DesktopComputerSetupSchema.fields.firewall,
  }),
);
const decodeWindowsState = Schema.decodeEffect(WindowsState);

/** The program other devices reach: the background service's own, or this app. */
const networkProgram = Effect.fn("ComputerSetup.networkProgram")(function* (service: boolean) {
  const path = yield* Path.Path;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return service
    ? path.join(environment.baseDir, "runtime", "current", "t3.exe")
    : yield* HostProcess.ExecutablePath;
});

const readWindows = Effect.fn("ComputerSetup.readWindows")(function* () {
  const exposure = yield* DesktopServerExposure.DesktopServerExposure;
  const service = serviceRow(yield* readService);
  const state = yield* outputOf(
    windowsPowerShellPath(yield* HostProcess.Environment),
    windowsStateArguments({
      program: yield* networkProgram(service === true),
      port: (yield* exposure.backendConfig).port,
    }),
  ).pipe(
    Effect.flatMap((json) => decodeWindowsState(json ?? "")),
    Effect.orElseSucceed(() => ({ systemName: "", firewall: "unknown" as const })),
  );
  return {
    system: "windows",
    systemName: state.systemName.replace(/^Microsoft /, "").slice(0, 60) || "Windows",
    canAsk: true,
    background: service,
    backgroundAdded: yield* readBackgroundAdded,
    service,
    // The rule names a program, and without an answer about the service that may be the wrong one.
    firewall: service === "unknown" ? "unknown" : state.firewall,
    agentBrowser: null,
    sandbox: null,
  } satisfies DesktopComputerSetup;
});

/** What is there now, read back from the system each time. */
export const readComputerSetup = Effect.fn("ComputerSetup.read")(function* () {
  switch (yield* HostProcess.Platform) {
    case "win32":
      return yield* readWindows();
    case "linux":
      return yield* readLinux();
    default: {
      const service = serviceRow(yield* readService);
      return {
        system: "mac",
        systemName: "macOS",
        canAsk: false,
        background: service,
        backgroundAdded: yield* readBackgroundAdded,
        service,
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

/** Adds what is missing, or takes back what it added. What was there before is not its own. */
const changeBackground = Effect.fn("ComputerSetup.changeBackground")(function* (
  before: DesktopComputerSetup,
  on: boolean,
) {
  const settings = yield* DesktopAppSettings.DesktopAppSettings;
  const added = new Set(before.backgroundAdded);
  const note = () => settings.setBackgroundAdded([...added]);
  if (!on) {
    // First, as the app starts again without the service, and nothing said here would be seen.
    if (added.has("linger")) {
      if (!(yield* setLinger(false))) return "failed" satisfies Outcome;
      added.delete("linger");
      yield* note();
    }
    if (added.has("service")) {
      yield* DesktopServiceConnection.runBundledCli("update", ["service", "uninstall"]);
      added.delete("service");
      yield* note();
    }
    return "done" satisfies Outcome;
  }
  const service = yield* readService;
  const addsLinger = before.system === "linux" && (yield* readLinger()) === false;
  if (addsLinger) {
    // `loginctl` shows the system's own prompt itself, where one is needed. Its exit code does not
    // tell a closed prompt from a refusal, so the page says something in both cases.
    if (!(yield* setLinger(true))) return "not-allowed" satisfies Outcome;
    added.add("linger");
    yield* note();
  }
  if (service === "ready") return "done" satisfies Outcome;
  const installed = yield* installService.pipe(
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
      return yield* runWithPkexec(yield* appImageSandboxCommand(image, change.on));
    }
    case "firewall":
      return before.system === "windows" && before.firewall !== "unknown"
        ? yield* runWithUac({
            on: change.on,
            program: yield* networkProgram(before.service === true),
          })
        : "failed";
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
      // The rule is there. The page says it when that does not help.
      return ["on", "overruled", "public"].includes(firewall ?? "") === change.on;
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
  const before = yield* readComputerSetup();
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
    (settings.startsServiceOnce || (before.service === true && setup.service === false));
  return { result, handsOver };
}, oneAtATime.withPermits(1));
