// oxlint-disable effecttsgo/node-builtin-import -- `node:crypto` names an icon file by its content.
import * as NodeCrypto from "node:crypto";

import type { WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { workspaceAppLink } from "@t3tools/shared/workspaces";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { getDesktopScheme } from "../electron/ElectronProtocol.ts";

const HEADER_BYTES = 6;
const ENTRY_BYTES = 16;

/** An icon file of PNG pictures, which Windows reads since Vista. */
export function packIco(icons: WorkspaceTaskbarMark["icons"]): Uint8Array {
  const directory = HEADER_BYTES + ENTRY_BYTES * icons.length;
  const file = new Uint8Array(icons.reduce((size, { png }) => size + png.length, directory));
  const view = new DataView(file.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, icons.length, true);
  let offset = directory;
  for (const [index, { size, png }] of icons.entries()) {
    const entry = HEADER_BYTES + ENTRY_BYTES * index;
    // 0 stands for 256, which does not fit the byte.
    view.setUint8(entry, size % 256);
    view.setUint8(entry + 1, size % 256);
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.length, true);
    view.setUint32(entry + 12, offset, true);
    file.set(png, offset);
    offset += png.length;
  }
  return file;
}

/** How to give a window the taskbar button of its workspace. */
export const workspaceTaskbarButton = Effect.fn("desktop.workspaceTaskbar.button")(function* ({
  id,
  name,
  icons,
}: WorkspaceTaskbarMark) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "win32") {
    const picture = icons.reduce((best, icon) => (icon.size > best.size ? icon : best));
    // Linux desktops group windows by the app's one class, so only the picture differs.
    const image = Electron.nativeImage.createFromBuffer(Buffer.from(picture.png));
    return (window: Electron.BrowserWindow) => window.setIcon(image);
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = packIco(icons);
  const hash = NodeCrypto.createHash("sha256").update(file).digest("hex");
  const directory = path.join(environment.stateDir, "workspace-icons");
  // A new picture gets a new file: Windows caches icons by path, and a pinned button keeps the old.
  const iconPath = path.join(directory, `${id}-${hash.slice(0, 12)}.ico`);
  if (!(yield* fileSystem.exists(iconPath))) {
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    yield* fileSystem.writeFile(iconPath, file);
  }
  const executable = yield* HostProcess.ExecutablePath;
  const link = workspaceAppLink(getDesktopScheme(environment.isDevelopment), id);
  return (window: Electron.BrowserWindow) => {
    window.setAppDetails({
      appId: `${environment.appUserModelId}.${id}`,
      appIconPath: iconPath,
      appIconIndex: 0,
      // A development run is Electron with arguments of its own, which a pinned button cannot repeat.
      ...(environment.isPackaged
        ? { relaunchCommand: `"${executable}" "${link}"`, relaunchDisplayName: `${name} - T3 Code` }
        : {}),
    });
    window.setIcon(iconPath);
  };
});
