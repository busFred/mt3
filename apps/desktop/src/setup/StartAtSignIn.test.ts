import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import { changeStartAtSignIn, readStartAtSignIn, refreshStartAtSignIn } from "./StartAtSignIn.ts";

it.effect(
  "starts the AppImage itself at sign-in, follows its new name, and respects the desktop",
  () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const linuxAutostartDir = path.join(
        yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-autostart-" }),
        "autostart",
      );
      const file = path.join(linuxAutostartDir, "t3code.desktop");
      const started = Effect.map(
        fileSystem.readFileString(file),
        (entry) => /^Exec=(.*)$/m.exec(entry)?.[1],
      );
      const as = (appImage: string) =>
        Effect.provideService(DesktopEnvironment.DesktopEnvironment, {
          path,
          platform: "linux",
          isPackaged: true,
          displayName: "T3 Code",
          linuxAutostartDir,
          linuxDesktopEntryName: "t3code.desktop",
          desktopLauncherPath: Option.none(),
          appImagePath: Option.some(appImage),
        } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);
      const old = as("/home/me/My Apps/T3-Code-1.0.0.AppImage");
      const updated = as("/home/me/My Apps/T3-Code.AppImage");

      assert.strictEqual(yield* readStartAtSignIn.pipe(old), false);
      yield* changeStartAtSignIn(true).pipe(old);
      assert.strictEqual(yield* readStartAtSignIn.pipe(old), true);
      assert.strictEqual(
        yield* started,
        '"/home/me/My Apps/T3-Code-1.0.0.AppImage" --start-in-tray',
      );
      yield* refreshStartAtSignIn.pipe(updated);
      assert.strictEqual(yield* started, '"/home/me/My Apps/T3-Code.AppImage" --start-in-tray');

      const turnedOff = (yield* fileSystem.readFileString(file)).replace(
        "enabled=true",
        "enabled=false",
      );
      yield* fileSystem.writeFileString(file, turnedOff);
      yield* refreshStartAtSignIn.pipe(old);
      assert.strictEqual(yield* readStartAtSignIn.pipe(old), false);
      assert.strictEqual(yield* fileSystem.readFileString(file), turnedOff);

      yield* changeStartAtSignIn(false).pipe(old);
      assert.isFalse(yield* fileSystem.exists(file));
    }).pipe(
      Effect.scoped,
      Effect.provideService(HostProcess.ExecutablePath, "/tmp/.mount_T3/t3code"),
      Effect.provideService(ElectronApp.ElectronApp, {} as ElectronApp.ElectronApp["Service"]),
      Effect.provide(NodeServices.layer),
    ),
);
