// oxlint-disable-next-line effecttsgo/node-builtin-import -- Plain stand-ins, outside any Effect.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- As above.
import * as NodeFS from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type {
  BackgroundPart,
  DesktopComputerSetup,
  DesktopComputerSetupChange,
} from "@t3tools/contracts/computerSetup";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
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
  readonly firewall?: readonly [DesktopComputerSetup["firewall"], DesktopComputerSetup["firewall"]];
  /** Null: `loginctl` fails when asked. */
  linger?: boolean | null;
  /** Null: the service's state cannot be read. */
  service?: boolean | null;
  readonly problems?: readonly string[];
  readonly installFails?: boolean;
  /** `loginctl` refuses to turn lingering on, or off again. */
  readonly lingerRefuses?: "on" | "off";
  readonly added?: ReadonlyArray<BackgroundPart>;
  readonly browser?: string;
}

/** A computer of stand-ins. */
const change = Effect.fn("change")(
  function* (computer: Computer, input: DesktopComputerSetupChange) {
    const real = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* real.makeTempDirectoryScoped({ prefix: "t3-setup-" });
    const elevated: string[][] = [];
    const system = ["/run/systemd/system", "/usr/bin/pkexec"];
    const fileSystem = FileSystem.FileSystem.of({
      ...real,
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
        const systemName = "Microsoft Windows 11 Pro";
        return firewall === null
          ? { code: 1, out: "" }
          : { code: 0, out: JSON.stringify({ systemName, firewall }) };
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
    const { result, handsOver, added } = yield* Effect.gen(function* () {
      const changed = yield* changeComputerSetup(input);
      const settings = yield* (yield* DesktopAppSettings.DesktopAppSettings).get;
      return { ...changed, added: settings.backgroundAdded };
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.provideService(HostProcess.Platform, computer.platform),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provideService(HostProcess.Environment, {}),
      Effect.provideService(HostProcess.ExecutablePath, "C:\\T3 Code.exe"),
      Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
        path,
        serverRoot: home,
        baseDir: home,
      } as DesktopEnvironment.DesktopEnvironment["Service"]),
      Effect.provideService(DesktopServerExposure.DesktopServerExposure, {
        backendConfig: Effect.succeed({ port: 3773 }),
      } as DesktopServerExposure.DesktopServerExposure["Service"]),
      Effect.provideService(HostProcess.UserId, 1000),
      Effect.provide(
        DesktopAppSettings.layerTest({
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          backgroundAdded: computer.added ?? [],
        }),
      ),
    );
    const { outcome, setup } = result;
    return {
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
    Effect.map(change(...args), ({ outcome, background: now }) => ({ outcome, ...now }));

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
      const service = { ...computer, linger: true, service: true };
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
        added,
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

  it.effect("asks for no rights while the state cannot be read", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* firewall([null, null]), {
        outcome: "failed",
        now: "unknown",
        asks: 0,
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
