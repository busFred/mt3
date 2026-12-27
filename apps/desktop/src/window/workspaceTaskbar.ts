// oxlint-disable effecttsgo/node-builtin-import -- `node:crypto` names an icon file by its content.
import * as NodeCrypto from "node:crypto";

import type { WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

const HEADER_BYTES = 6;
const ENTRY_BYTES = 16;

/** An icon file of PNG pictures, which Windows reads since Vista. */
function packIco(icons: WorkspaceTaskbarMark["icons"]): Uint8Array {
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

const writeIconFile = Effect.fn("desktop.workspaceTaskbar.writeIconFile")(function* (
  id: string,
  file: Uint8Array,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hash = NodeCrypto.createHash("sha256").update(file).digest("hex");
  const directory = path.join(environment.stateDir, "workspace-icons");
  // A new picture gets a new file, as Windows caches icons by path.
  const name = `${id}-${hash.slice(0, 12)}.ico`;
  const iconPath = path.join(directory, name);
  if (yield* fileSystem.exists(iconPath)) return iconPath;
  yield* fileSystem.makeDirectory(directory, { recursive: true });
  yield* fileSystem.writeFile(iconPath, file);
  const old = (yield* fileSystem.readDirectory(directory)).filter(
    (entry) => entry.startsWith(`${id}-`) && entry !== name,
  );
  yield* Effect.forEach(old, (entry) => fileSystem.remove(path.join(directory, entry)), {
    discard: true,
  });
  return iconPath;
});

/**
 * How to give a window the picture of its workspace. Every window stays behind the app's one
 * taskbar button, and the picture stands where a desktop shows a window's own.
 */
export const workspaceWindowPicture = Effect.fn("desktop.workspaceTaskbar.picture")(function* ({
  id,
  icons,
}: WorkspaceTaskbarMark) {
  const { platform } = yield* DesktopEnvironment.DesktopEnvironment;
  if (platform === "darwin") return () => {};
  // Windows takes the sharp picture for each size from a file.
  const picture =
    platform === "win32"
      ? yield* writeIconFile(id, packIco(icons))
      : Electron.nativeImage.createFromBuffer(
          Buffer.from(icons.reduce((best, icon) => (icon.size > best.size ? icon : best)).png),
        );
  return (window: Electron.BrowserWindow) => window.setIcon(picture);
});
