// oxlint-disable-next-line effecttsgo/node-builtin-import -- Plain stand-ins, outside any Effect.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- As above.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type {
  ComputerSetupPart,
  DesktopComputerSetupChange,
} from "@t3tools/contracts/computerSetup";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import type { HomeOwner } from "../backend/DesktopHomeOwner.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import type { Attachment } from "../backend/DesktopServiceConnection.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopTray from "../window/DesktopTray.ts";
import { changeComputerSetup } from "./ComputerSetup.ts";
import { LINUX_ELEVATED } from "./linuxScripts.ts";
import {
  WINDOWS_ASK_ARGUMENTS,
  windowsElevatedCommand,
  windowsElevatedText,
} from "./windowsScripts.ts";

/** The file and the hash in a command for the administrator prompt, and all of its text. */
function readCommand(command: string) {
  const text = Buffer.from(command.split(" ").at(-1)!, "base64").toString("utf16le");
  const file = /ReadAllBytes\('((?:[^']|'')*)'\)/.exec(text)![1]!.replaceAll("''", "'");
  return { text, file, sha256: /'([0-9a-f]{64})'/.exec(text)![1]! };
}

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

interface Computer {
  readonly platform: "linux" | "win32";
  /** What the administrator prompt ends with; 0 does what was asked. */
  readonly prompt?: number;
  /** What Windows says about the firewall before and after the prompt; null says nothing. */
  readonly firewall?: readonly [string | null, string | null];
  /** Null: `loginctl` fails when asked. */
  linger?: boolean | null;
  /** Null: the service's state cannot be read. */
  service?: boolean | null;
  readonly problems?: readonly string[];
  readonly installFails?: boolean;
  /** `loginctl` refuses to turn lingering on, or off again. */
  readonly lingerRefuses?: "on" | "off";
  readonly added?: ReadonlyArray<ComputerSetupPart>;
  /** What the page wrote into `service.env`. */
  readonly written?: Readonly<Record<string, string>>;
  readonly browser?: string;
  /** The text of `service.env`. */
  readonly env?: string;
  /** The server the app is connected to; without one it runs its own. */
  readonly attached?: Pick<HomeOwner, "port" | "host" | "serviceManaged">;
  /** Whether the app's own server lets the network in, and its port. */
  readonly network?: boolean;
  readonly port?: number;
  /** What the program is for that our firewall rule names. */
  readonly madeFor?: string;
  /** The state of the service cannot be read from this question on. */
  readonly silentAfter?: number;
  /** The app runs as an AppImage where AppArmor blocks its sandbox; true: with a profile. */
  readonly appImage?: boolean;
}

/** A computer of stand-ins. */
const change = Effect.fn("change")(
  function* (computer: Computer, input: DesktopComputerSetupChange) {
    const real = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* real.makeTempDirectoryScoped({ prefix: "t3-setup-" });
    const elevated: string[][] = [];
    const envFile = path.join(home, "service.env");
    if (computer.env !== undefined) yield* real.writeFileString(envFile, computer.env);
    const readEnv = () =>
      NodeFS.existsSync(envFile) ? NodeFS.readFileSync(envFile, "utf8") : null;
    let envAtInstall = null as string | null;
    let questions = 0;
    let asked: unknown = null;
    const image = path.join(home, "T3-Code.AppImage");
    yield* real.writeFileString(image, "");
    let hasProfile = computer.appImage === true;
    const profile = `abi <abi/4.0>,
include <tunables/global>
profile "t3code-appimage-1000" "${yield* real.realPath(image)}" flags=(unconfined) {
  userns,
}`;
    const system = ["/run/systemd/system", "/usr/bin/pkexec"];
    const fileSystem = FileSystem.FileSystem.of({
      ...real,
      readFileString: (name, ...rest) =>
        name === "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"
          ? Effect.succeed(computer.appImage === undefined ? "0" : "1")
          : name === "/etc/apparmor.d/t3code-appimage-1000" && hasProfile
            ? Effect.succeed(profile)
            : real.readFileString(name, ...rest),
      exists: (name) => (system.includes(name) ? Effect.succeed(true) : real.exists(name)),
    });
    const answer = (command: string, args: readonly string[], env: NodeJS.ProcessEnv) => {
      const prompt = computer.prompt ?? 0;
      if (command === "loginctl") {
        if (args[0] === "show-user")
          return computer.linger === null
            ? { code: 1, out: "" }
            : { code: 0, out: computer.linger === true ? "yes" : "no" };
        const wanted = args[0] === "enable-linger";
        if (computer.lingerRefuses === (wanted ? "on" : "off")) return { code: 1, out: "" };
        computer.linger = wanted;
        return { code: 0, out: "" };
      }
      if (args.includes("service")) {
        if (computer.service === null) return { code: 1, out: "" };
        if (args.includes("status") && questions++ === computer.silentAfter)
          return { code: 1, out: "" };
        if (args.includes("install")) envAtInstall = readEnv();
        if (args.includes("install") && computer.installFails) return { code: 1, out: "" };
        if (args.includes("install")) computer.service = true;
        if (args.includes("uninstall")) computer.service = false;
        const installed = computer.service === true;
        const problems = computer.problems ?? [];
        const status = { installed, running: false, current: installed, problems };
        return { code: 0, out: JSON.stringify(status) };
      }
      if (args.includes("browser")) return { code: 0, out: computer.browser ?? "" };
      if (command === "/usr/bin/pkexec") {
        elevated.push(args.slice(1));
        if (computer.appImage !== undefined && prompt === 0)
          hasProfile = args.some((arg) => arg.includes('t3code-appimage-1000" "'));
        return { code: prompt, out: "" };
      }
      if (args.join(" ") === WINDOWS_ASK_ARGUMENTS.join(" ")) {
        const command = readCommand(env.T3_SETUP_COMMAND!);
        const text = NodeFS.readFileSync(command.file, "utf8");
        if (sha256(text) !== command.sha256) return { code: 1, out: "" };
        elevated.push([
          Buffer.from(/FromBase64String\('([^']*)'\)/.exec(text)![1]!, "base64").toString("utf8"),
        ]);
        return { code: prompt, out: "" };
      }
      if (command.endsWith("powershell.exe")) {
        const firewall = computer.firewall?.[elevated.length === 0 ? 0 : 1] ?? null;
        const text = Buffer.from(args.at(-1)!, "base64").toString("utf16le");
        asked = JSON.parse(
          Buffer.from(/FromBase64String\('([^']*)'\)/.exec(text)![1]!, "base64").toString("utf8"),
        );
        const madeFor = computer.madeFor ?? "";
        const systemName = "Microsoft Windows 11 Pro";
        return firewall === null
          ? { code: 1, out: "" }
          : { code: 0, out: JSON.stringify({ systemName, firewall, madeFor }) };
      }
      return { code: 1, out: "" };
    };
    const spawner = ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        if (command._tag !== "StandardCommand") throw new Error("unexpected pipe");
        const { code, out } = answer(command.command, command.args.map(String), {
          ...command.options.env,
        } as NodeJS.ProcessEnv);
        const exitCode = ChildProcessSpawner.ExitCode(code);
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(exitCode),
          exitStatus: Effect.succeed({ _tag: "Exited", code: exitCode }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          unref: Effect.succeed(Effect.void),
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode(out)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
        });
      }),
    );
    const localBackendAttachment = yield* Ref.make(
      Option.fromNullishOr(computer.attached).pipe(
        Option.map((attached) => {
          const owner = { pid: 1, ...attached };
          return { owner, readOwner: Effect.succeedSome(owner) } as Attachment;
        }),
      ),
    );
    const { result, handsOver, added, written } = yield* Effect.gen(function* () {
      const changed = yield* changeComputerSetup(input);
      const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
      return { ...changed, added: settings.computerSetupAdded, written: settings.computerSetupEnv };
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.Platform, computer.platform),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(
        HostProcess.Environment,
        computer.appImage === undefined ? {} : { APPIMAGE: image },
      ),
      Effect.provideService(HostProcess.ExecutablePath, "C:\\T3 Code.exe"),
      Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
        path,
        serverRoot: home,
        baseDir: home,
      } as DesktopEnvironment.DesktopEnvironment["Service"]),
      Effect.provideService(DesktopServerExposure.DesktopServerExposure, {
        // As in the app: its own state has no port while it is connected to another server.
        backendConfig: Effect.succeed({ port: computer.attached ? 0 : (computer.port ?? 3773) }),
        getState: Effect.succeed({
          mode: computer.network === true ? "network-accessible" : "local-only",
          tailscaleServeEnabled: false,
          tailscaleServePort: 443,
        }),
      } as DesktopServerExposure.DesktopServerExposure["Service"]),
      Effect.provideService(DesktopState.DesktopState, {
        localBackendAttachment,
      } as DesktopState.DesktopState["Service"]),
      Effect.provideService(ElectronApp.ElectronApp, {} as ElectronApp.ElectronApp["Service"]),
      Effect.provideService(DesktopTray.DesktopTray, {} as DesktopTray.DesktopTray["Service"]),
      Effect.provideService(HostProcess.UserId, 1000),
      Effect.provide(
        DesktopAppSettings.layerTest({
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          computerSetupAdded: computer.added ?? [],
          computerSetupEnv: computer.written ?? {},
        }),
      ),
    );
    const { outcome, setup } = result;
    return {
      asked,
      env: { atInstall: envAtInstall, after: readEnv() },
      written,
      added,
      outcome,
      setup,
      elevated,
      background: { on: setup.background, added, linger: computer.linger, handsOver },
    };
  },
  Effect.scoped,
  Effect.provide(NodeServices.layer),
);

describe("keeping T3 Code running", () => {
  const on = { step: "background", on: true } as const;
  const off = { step: "background", on: false } as const;
  const computer = { platform: "linux" } as const;
  const background = (...args: Parameters<typeof change>) =>
    Effect.map(change(...args), ({ outcome, background: now }) => ({
      outcome,
      ...now,
    }));

  it.effect("takes back only what it added", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* background({ ...computer }, on), {
        outcome: "done",
        on: true,
        added: ["linger", "service"],
        linger: true,
        handsOver: true,
      });
      const lingered = yield* background({ ...computer, linger: true }, on);
      assert.deepInclude(lingered, { outcome: "done", added: ["service"], linger: true });
      const attached = { port: 3773, host: "127.0.0.1", serviceManaged: true };
      const service = { ...computer, linger: true, service: true, attached };
      assert.deepStrictEqual(yield* background({ ...service, added: ["service"] }, off), {
        outcome: "done",
        on: false,
        added: [],
        linger: true,
        handsOver: true,
      });
      assert.deepStrictEqual(yield* background({ ...service, added: ["linger"] }, off), {
        outcome: "done",
        on: false,
        added: [],
        linger: false,
        handsOver: false,
      });
    }),
  );

  it.effect("says it when a step does not work, and leaves nothing half done", () =>
    Effect.gen(function* () {
      const failed = yield* background({ ...computer, installFails: true }, on);
      assert.deepInclude(failed, { outcome: "failed", on: false, added: [], linger: false });
      const stuck = { ...computer, installFails: true, lingerRefuses: "off" } as const;
      assert.deepInclude(yield* background({ ...stuck }, on), {
        outcome: "linger-left-on",
        added: ["linger"],
      });
      const refused = yield* background({ ...computer, lingerRefuses: "on" }, on);
      assert.deepInclude(refused, { outcome: "not-allowed", on: false, added: [] });
      const added = ["linger", "service"] as const;
      const kept = { ...computer, linger: true, service: true, lingerRefuses: "off" } as const;
      assert.deepInclude(yield* background({ ...kept, added }, off), {
        outcome: "failed",
        on: true,
        added: [...added],
        handsOver: false,
      });
    }),
  );

  it.effect("does not call it off, or change it, when the system does not say", () =>
    Effect.gen(function* () {
      for (const unread of [{ linger: null }, { service: null }]) {
        const result = yield* background({ ...computer, ...unread }, on);
        assert.deepInclude(result, { outcome: "failed", on: "unknown", added: [] });
      }
    }),
  );

  it.effect("repairs a service that does not start by itself, and calls it not its own", () =>
    Effect.gen(function* () {
      const idle = { linger: true, service: true, problems: ["service-disabled"] };
      const result = yield* background({ ...computer, ...idle }, on);
      assert.deepInclude(result, { outcome: "done", on: true, added: [], handsOver: true });
    }),
  );
});

describe("the network of the background service", () => {
  const on = { step: "background", on: true } as const;
  const off = { step: "background", on: false } as const;
  const linux = { platform: "linux", linger: true } as const;

  it.effect("is the app's own, and gone again with the service", () =>
    Effect.gen(function* () {
      const open = yield* change({ ...linux, network: true, port: 3774, env: "MINE=1\n" }, on);
      const text = "MINE=1\nT3CODE_LAN=true\nT3CODE_PORT=3774\nT3CODE_TAILSCALE_SERVE=false\n";
      assert.strictEqual(open.outcome, "done");
      assert.deepStrictEqual(open.env, { atInstall: text, after: text });
      const attached = { port: 3774, host: "0.0.0.0", serviceManaged: true };
      const { added, written } = open;
      const service = { ...linux, service: true, attached, added, written };
      const closed = yield* change({ ...service, env: text }, off);
      assert.deepInclude(closed, { outcome: "done", added: [] });
      assert.deepStrictEqual(closed.written, {});
      assert.strictEqual(closed.env.after, "MINE=1\n");
      const edited = text.replace("LAN=true", "LAN=false").replace("3774", "4000");
      const kept = yield* change({ ...service, env: edited }, off);
      assert.strictEqual(kept.env.after, "MINE=1\nT3CODE_LAN=false\nT3CODE_PORT=4000\n");
      const failed = yield* change({ ...linux, network: true, installFails: true }, on);
      assert.deepInclude(failed, { outcome: "failed", added: [] });
      assert.strictEqual(failed.env.after, "");
    }),
  );

  it.effect("stays as the user wrote it, and the page says what that means", () =>
    Effect.gen(function* () {
      const env = "T3CODE_HOST=127.0.0.1\nT3CODE_PORT=4000\nT3CODE_TAILSCALE_SERVE=true\n";
      const result = yield* change({ ...linux, network: true, port: 3774, env }, on);
      assert.strictEqual(result.outcome, "done");
      assert.deepStrictEqual(result.env, { atInstall: env, after: env });
      assert.strictEqual(result.setup.serviceNetwork, false);
    }),
  );

  it.effect("installs nothing when the second look at the service gives no answer", () =>
    Effect.gen(function* () {
      const result = yield* change({ platform: "linux", network: true, silentAfter: 1 }, on);
      assert.deepInclude(result, { outcome: "failed", added: [] });
      assert.deepStrictEqual(result.env, { atInstall: null, after: null });
      assert.strictEqual(result.background.handsOver, false);
    }),
  );
});

describe("the server that runs now", () => {
  const off = { step: "background", on: false } as const;
  const rule = { step: "firewall", on: true } as const;
  const windows = { platform: "win32", service: true, firewall: ["off", "on"] } as const;

  it.effect("gives the firewall its program and its port", () =>
    Effect.gen(function* () {
      const service = yield* change(
        { ...windows, attached: { port: 3774, host: "0.0.0.0", serviceManaged: true } },
        rule,
      );
      assert.strictEqual(service.setup.server, "service");
      assert.match(JSON.stringify(service.asked), /current.*t3\.exe","port":3774/);
      assert.match(service.elevated[0]![0]!, /current.*t3\.exe/);
      // The service is set up, and the user chose the app's own server this time.
      const own = yield* change({ ...windows, port: 3775 }, rule);
      assert.deepInclude(own.setup, { service: true, server: "app" });
      assert.deepStrictEqual(own.asked, { program: "C:\\T3 Code.exe", port: 3775 });
      assert.include(own.elevated[0]![0]!, "T3 Code.exe");
    }),
  );

  it.effect("is not a program to open up when T3 Code did not start it", () =>
    Effect.gen(function* () {
      const result = yield* change({ ...windows, attached: { port: 3773, host: "0.0.0.0" } }, rule);
      assert.deepInclude(result, { outcome: "failed", elevated: [] });
      assert.isNull(result.setup.firewall);
    }),
  );

  it.effect("goes on when a service it does not use is taken away", () =>
    Effect.gen(function* () {
      const result = yield* change({ ...windows, added: ["service"] }, off);
      assert.deepInclude(result.background, { on: false, added: [], handsOver: false });
    }),
  );

  it.effect("does not use a service that `t3 service stop` turned off, and it stays set up", () =>
    Effect.gen(function* () {
      const problems = ["service-disabled", "service-stopped"];
      const stopped = yield* change({ ...windows, problems }, rule);
      assert.deepInclude(stopped.setup, { background: true, service: true, server: "app" });
      const absent = yield* change({ ...windows, service: false }, rule);
      assert.deepInclude(absent.setup, { background: false, service: false });
    }),
  );

  it.effect("tells whose rule is there after a change, and can take it away", () =>
    Effect.gen(function* () {
      const moved = (madeFor: string, after: string, on: boolean) =>
        Effect.map(
          change({ ...windows, madeFor, firewall: ["moved", after] }, { step: "firewall", on }),
          ({ outcome, setup, elevated }) => [outcome, setup.firewall, elevated.length],
        );
      const app = "c:\\t3 code.EXE";
      assert.deepStrictEqual(yield* moved(app, "moved", true), ["failed", "for-app", 1]);
      assert.deepStrictEqual(yield* moved("D:\\old.exe", "off", false), ["done", "off", 1]);
      assert.deepStrictEqual(yield* moved("D:\\old.exe", "moved", false), [
        "failed",
        "for-other",
        1,
      ]);
    }),
  );
});

it.effect("takes away only a sandbox profile that this page added", () =>
  Effect.gen(function* () {
    const sandbox = (computer: Partial<Computer>, on: boolean) =>
      Effect.map(
        change({ platform: "linux", ...computer }, { step: "sandbox", on }),
        ({ outcome, setup, added, elevated }) => [outcome, setup.sandbox, added, elevated.length],
      );
    assert.deepStrictEqual(yield* sandbox({ appImage: false }, true), [
      "done",
      true,
      ["sandbox"],
      1,
    ]);
    assert.deepStrictEqual(yield* sandbox({ appImage: true }, false), ["failed", true, [], 0]);
    const added = ["sandbox"] as const;
    assert.deepStrictEqual(yield* sandbox({ appImage: true, added }, false), [
      "done",
      false,
      [],
      1,
    ]);
  }),
);

it.effect("calls the agents' browser ready only when it says so", () =>
  Effect.gen(function* () {
    const install = { step: "agent-browser" } as const;
    const answered = (browser: string) =>
      Effect.map(
        change({ platform: "linux", browser }, install),
        ({ outcome, setup, elevated }) => {
          assert.deepStrictEqual(elevated, [[...LINUX_ELEVATED.agentBrowser]]);
          return [outcome, setup.agentBrowser];
        },
      );
    const state = (missing: object) =>
      JSON.stringify({
        browser: false,
        profile: false,
        libraries: false,
        fonts: false,
        ...missing,
      });
    assert.deepStrictEqual(yield* answered("not JSON"), ["unchecked", "unknown"]);
    assert.deepStrictEqual(yield* answered(state({ libraries: true })), ["failed", false]);
    assert.deepStrictEqual(yield* answered(state({ browser: true })), ["done", "not-yet"]);
    assert.deepStrictEqual(yield* answered(state({})), ["done", true]);
  }),
);

describe("Windows' firewall", () => {
  const letIn = { step: "firewall", on: true } as const;
  const firewall = (firewall: Computer["firewall"], prompt = 0) =>
    Effect.map(
      change({ platform: "win32", firewall: firewall!, prompt }, letIn),
      ({ outcome, setup, elevated }) => ({ outcome, now: setup.firewall, asks: elevated.length }),
    );

  it.effect("says what Windows says afterwards", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* firewall(["off", "on"]), {
        outcome: "done",
        now: "on",
        asks: 1,
      });
      assert.deepInclude(yield* firewall(["off", "off"]), { outcome: "failed", now: "off" });
      assert.deepInclude(yield* firewall(["off", "off"], 77), { outcome: "cancelled" });
      assert.deepInclude(yield* firewall(["off", "overruled"]), { now: "overruled" });
      assert.deepInclude(yield* firewall(["off", null]), { outcome: "unchecked", now: "unknown" });
    }),
  );

  it.effect("does not call a change failed because the state could not be read before it", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* firewall([null, "on"]), {
        outcome: "done",
        now: "on",
        asks: 1,
      });
    }),
  );
});

describe("the command for Windows' administrator prompt", () => {
  const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
  const file = "C:\\Users\\Somebody O'Long-Name\\AppData\\Local\\Temp\\t3-setup-AbCdEf\\setup.txt";

  it("stays under 2,000 characters, and names one text by its hash", () => {
    for (const on of [true, false]) {
      const text = windowsElevatedText({ on, program: "C:\\T3 Code.exe" });
      const command = windowsElevatedCommand(shell, file, text)!;
      assert.isBelow(`"${shell}" ${command}`.length, 2_000);
      assert.deepInclude(readCommand(command), { file, sha256: sha256(text) });
    }
    assert.isNull(windowsElevatedCommand(shell, `C:\\${"x".repeat(400)}`, ""));
  });

  it("puts values into the text only as base64", () => {
    const program = `C:\\x'); Remove-Item C:\\ -Recurse; ('.exe`;
    const text = windowsElevatedText({ on: true, program });
    assert.notInclude(text, "Remove-Item C:");
    assert.match(text, /FromBase64String\('[A-Za-z0-9+/=]+'\)/);
  });
});
