import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  escapeDesktopEntryExecArgument,
  escapeDesktopEntryString,
} from "@t3tools/shared/linuxAppImage";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { START_IN_TRAY_ARGUMENT } from "../app/startInTray.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";

const autostartFile = Effect.map(DesktopEnvironment.DesktopEnvironment, (environment) =>
  environment.path.join(environment.linuxAutostartDir, environment.linuxDesktopEntryName),
);

const autostartEntry = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const executable = yield* HostProcess.ExecutablePath;
  // Inside a running AppImage the executable is in a mount that is gone at the next sign-in.
  const program = Option.getOrElse(
    Option.orElse(environment.desktopLauncherPath, () => environment.appImagePath),
    () => executable,
  );
  return [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeDesktopEntryString(environment.displayName)}`,
    `Exec=${escapeDesktopEntryExecArgument(program)} ${START_IN_TRAY_ARGUMENT}`,
    `TryExec=${escapeDesktopEntryString(program)}`,
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
});

/** Both are how a desktop's own settings turn an entry off and keep its file. */
const isTurnedOff = (entry: string) =>
  /^\s*(?:Hidden\s*=\s*true|X-GNOME-Autostart-enabled\s*=\s*false)\s*$/im.test(entry);

/** Null where the app is not installed, or never has a tray. */
export const readStartAtSignIn = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (!environment.isPackaged) return null;
  if (environment.platform === "win32") {
    const { startsAtSignIn } = yield* ElectronApp.ElectronApp;
    return yield* startsAtSignIn([START_IN_TRAY_ARGUMENT]);
  }
  if (environment.platform !== "linux") return null;
  const fileSystem = yield* FileSystem.FileSystem;
  const file = yield* autostartFile;
  if (!(yield* fileSystem.exists(file))) return false;
  return !isTurnedOff(yield* fileSystem.readFileString(file));
}).pipe(Effect.orElseSucceed(() => "unknown" as const));

export const changeStartAtSignIn = Effect.fn("StartAtSignIn.change")(function* (on: boolean) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform === "win32") {
    const { setStartsAtSignIn } = yield* ElectronApp.ElectronApp;
    return yield* setStartsAtSignIn(on, [START_IN_TRAY_ARGUMENT]);
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const file = yield* autostartFile;
  if (!on) return yield* fileSystem.remove(file, { force: true });
  yield* fileSystem.makeDirectory(environment.linuxAutostartDir, { recursive: true });
  yield* fileSystem.writeFileString(file, yield* autostartEntry);
});

/** An update can bring an AppImage with another name. Windows' installer keeps the program's path. */
export const refreshStartAtSignIn = Effect.gen(function* () {
  const { platform } = yield* DesktopEnvironment.DesktopEnvironment;
  if (platform !== "linux" || (yield* readStartAtSignIn) !== true) return;
  const fileSystem = yield* FileSystem.FileSystem;
  const entry = yield* autostartEntry;
  if ((yield* fileSystem.readFileString(yield* autostartFile)) === entry) return;
  yield* changeStartAtSignIn(true);
}).pipe(
  Effect.catch((cause) =>
    Effect.logWarning("Could not refresh the start at sign-in.", { cause: cause.message }),
  ),
  Effect.withSpan("StartAtSignIn.refresh"),
);
