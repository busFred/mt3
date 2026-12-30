import type * as Path from "effect/Path";

import { isServerInternalFile, type ServerInternalRoots } from "../auth/serverInternalPaths.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

export const FOLDER_ROUTE_PREFIX = "/api/folder";

export const UPLOAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const partialFileName = (id: string) => `.${id}.t3-part`;
const isPartialFile = (name: string) =>
  name.startsWith(".") && name.endsWith(".t3-part") && UPLOAD_ID.test(name.slice(1, -8));

// Windows opens a device for these, also with an extension, spaces before it or superscript digits.
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|(?:com|lpt)[0-9¹²³])[ ]*(?:\..*)?$/i;
// `:` names another stream of a file. Windows drops dots and spaces at the end of a name.
const WINDOWS_REFUSED = /[<>:"/\\|?*]|[. ]$/;

/** Whether a name can stand for one entry of a folder, and for nothing else. */
export function isEntryName(name: string, platform: NodeJS.Platform): boolean {
  if (name === "" || name === "." || name === ".." || /[/\0]/.test(name)) return false;
  // Not finished, or left by a crash: nobody opens these.
  if (isPartialFile(name)) return false;
  if (platform !== "win32") return true;
  return !/\p{Cc}/u.test(name) && !WINDOWS_REFUSED.test(name) && !WINDOWS_DEVICE.test(name);
}

/** The path of a URL as it was sent. `new URL` would resolve `..` before anybody can refuse it. */
export const rawUrlPath = (url: string) =>
  url.replace(/^https?:\/\/[^/?#]*/i, "").replace(/[?#].*$/s, "");

/** The names below the opened folder, or null when one of them is not a plain name. */
export function entryNames(
  rawPath: string,
  platform: NodeJS.Platform,
): ReadonlyArray<string> | null {
  try {
    const names = rawPath
      .split("/")
      .filter((part) => part !== "")
      .map(decodeURIComponent);
    return names.every((name) => isEntryName(name, platform)) ? names : null;
  } catch {
    return null;
  }
}

/** Takes real paths: links, short 8.3 names and other letter cases are resolved before. */
export const isServedPath = (
  path: Path.Path,
  real: string,
  folder: { readonly root: string; readonly internal: ServerInternalRoots },
) => isWithinRoot(path, real, folder.root) && !isServerInternalFile(path, real, folder.internal);

/** Moving, copying or deleting such a folder would take the server's own files along. */
export const holdsServerFiles = (path: Path.Path, real: string, internal: ServerInternalRoots) =>
  isWithinRoot(path, internal.stateDir, real) || isWithinRoot(path, internal.secretsDir, real);
