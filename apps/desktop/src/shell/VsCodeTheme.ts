import type { DesktopVsCodeTheme } from "@t3tools/contracts/ipc";
import { readVsCodeJson } from "@t3tools/shared/vscodeThemeImport";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const EXTENSION_FOLDERS = [".vscode", ".vscode-insiders", ".vscode-oss"];
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_INCLUDES = 8;

// The app shows "MyGreyout" as "My Greyout".
const comparable = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const readJson = Effect.fn("desktop.vsCodeTheme.readJson")(
  function* (file: string) {
    const fs = yield* FileSystem.FileSystem;
    const { size } = yield* fs.stat(file);
    return size > MAX_FILE_BYTES ? null : readVsCodeJson(yield* fs.readFileString(file));
  },
  Effect.orElseSucceed(() => null),
);

const loadColors = Effect.fn("desktop.vsCodeTheme.loadColors")(function* (
  extension: string,
  themeFile: string,
) {
  const path = yield* Path.Path;
  const colors = new Map<string, string>();
  let file: string | null = path.resolve(extension, themeFile);
  for (let depth = 0; file !== null && depth < MAX_INCLUDES; depth += 1) {
    if (!file.startsWith(extension + path.sep)) break;
    const theme: Record<string, unknown> | null = yield* readJson(file);
    for (const [key, color] of Object.entries(theme?.colors ?? {})) {
      if (typeof color === "string" && !colors.has(key)) colors.set(key, color);
    }
    file =
      typeof theme?.include === "string" ? path.resolve(path.dirname(file), theme.include) : null;
  }
  return Object.fromEntries(colors);
});

/** The theme of that name installed in VS Code here. Of several versions the last one counts. */
export const findVsCodeTheme = Effect.fn("desktop.vsCodeTheme.find")(function* (
  homeDirectory: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const folder of EXTENSION_FOLDERS) {
    const root = path.join(homeDirectory, folder, "extensions");
    const names = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
    const versions = names.toSorted((a, b) => b.localeCompare(a, "en", { numeric: true }));
    for (const version of versions) {
      const extension = path.join(root, version);
      const manifest = yield* readJson(path.join(extension, "package.json"));
      const contributes = manifest?.contributes as { themes?: unknown } | undefined;
      const themes = Array.isArray(contributes?.themes) ? contributes.themes : [];
      for (const theme of themes) {
        if (
          typeof theme?.label !== "string" ||
          typeof theme.path !== "string" ||
          comparable(theme.label) !== comparable(name)
        )
          continue;
        return {
          uiTheme: String(theme.uiTheme),
          colors: yield* loadColors(extension, theme.path),
        } satisfies DesktopVsCodeTheme;
      }
    }
  }
  return null;
});
