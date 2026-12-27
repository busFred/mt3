// oxlint-disable effecttsgo/node-builtin-import -- `node:crypto` names an icon file by its content.
import * as NodeCrypto from "node:crypto";

import type { WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import { escapeDesktopEntryString } from "@t3tools/shared/linuxAppImage";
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

export interface WorkspaceTaskbarButton {
  readonly putOn: (window: Electron.BrowserWindow) => void;
  /** The desktop entry that gives a window a panel button of its own on Linux. */
  readonly desktopName?: string;
}

/** Desktops read a new entry after a moment, and leave a window that opens sooner in the app's group. */
const ENTRY_READ_AFTER = "1 second";

const entryNameOf = (appEntryName: string, id: string) =>
  `${appEntryName.replace(/\.desktop$/u, "")}.workspace-${id}.desktop`;

const writeIcon = Effect.fn("desktop.workspaceTaskbar.writeIcon")(function* (
  id: string,
  file: Uint8Array,
  extension: string,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const hash = NodeCrypto.createHash("sha256").update(file).digest("hex");
  const directory = path.join(environment.stateDir, "workspace-icons");
  // A new picture gets a new file, as desktops cache icons by path.
  const name = `${id}-${hash.slice(0, 12)}.${extension}`;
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

/** Writes the entry of a workspace and gives its name, or null where the app has none itself. */
const writeEntry = Effect.fn("desktop.workspaceTaskbar.writeEntry")(function* (
  { id, name }: WorkspaceTaskbarMark,
  iconPath: string,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = (entry: string) =>
    fileSystem
      .readFileString(path.join(environment.linuxApplicationsDir, entry))
      .pipe(Effect.orElseSucceed(() => null));
  const appEntry = yield* read(environment.linuxDesktopEntryName);
  const start = appEntry === null ? undefined : /^Exec=(.*) %U$/mu.exec(appEntry)?.[1];
  if (start === undefined) return null;
  const desktopName = entryNameOf(environment.linuxDesktopEntryName, id);
  const content = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${escapeDesktopEntryString(`${name} - ${environment.displayName}`)}`,
    `Exec=${start} ${workspaceAppLink(getDesktopScheme(environment.isDevelopment), id)}`,
    `Icon=${escapeDesktopEntryString(iconPath)}`,
    "Terminal=false",
    "NoDisplay=true",
    "StartupNotify=false",
    `StartupWMClass=${desktopName.replace(/\.desktop$/u, "")}`,
    "",
  ].join("\n");
  const existing = yield* read(desktopName);
  if (existing !== content) {
    yield* fileSystem.writeFileString(
      path.join(environment.linuxApplicationsDir, desktopName),
      content,
    );
  }
  if (existing === null) yield* Effect.sleep(ENTRY_READ_AFTER);
  return desktopName;
});

/**
 * How a window shows its workspace in the taskbar. On Windows all windows share the app's button,
 * and the picture stands beside the window's name in its list. On Linux, where such a list shows
 * no pictures, each workspace has a button of its own.
 */
export const workspaceTaskbarButton = Effect.fn("desktop.workspaceTaskbar.button")(function* (
  mark: WorkspaceTaskbarMark,
) {
  const { platform } = yield* DesktopEnvironment.DesktopEnvironment;
  if (platform === "win32") {
    const iconPath = yield* writeIcon(mark.id, packIco(mark.icons), "ico");
    return { putOn: (window) => window.setIcon(iconPath) } satisfies WorkspaceTaskbarButton;
  }
  if (platform !== "linux") return { putOn: () => {} } satisfies WorkspaceTaskbarButton;
  const { png } = mark.icons.reduce((best, icon) => (icon.size > best.size ? icon : best));
  const image = Electron.nativeImage.createFromBuffer(Buffer.from(png));
  const desktopName = yield* writeIcon(mark.id, png, "png").pipe(
    Effect.flatMap((iconPath) => writeEntry(mark, iconPath)),
    Effect.orElseSucceed(() => null),
  );
  return {
    putOn: (window) => window.setIcon(image),
    ...(desktopName === null ? {} : { desktopName }),
  } satisfies WorkspaceTaskbarButton;
});

/** Takes the entry of a deleted workspace away. */
export const forgetWorkspaceButton = Effect.fn("desktop.workspaceTaskbar.forget")(function* (
  id: string,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (environment.platform !== "linux") return;
  const fileSystem = yield* FileSystem.FileSystem;
  const entry = entryNameOf(environment.linuxDesktopEntryName, id);
  yield* fileSystem.remove(environment.path.join(environment.linuxApplicationsDir, entry), {
    force: true,
  });
});
