import type { ContextMenuItem, DesktopInstalledBrowser } from "@t3tools/contracts/ipc";
import { type M, msg } from "gt-react";

import { readLocalApi } from "~/localApi";

import { isBrowserPreviewFile } from "./openFileInPreview";

export type BrowserMenuAction =
  /** Submenu parent; never the activated id. */
  "open-in" | "open-in:integrated" | "open-in:default" | `open-in:installed:${string}`;

const INSTALLED = "open-in:installed:";
const NONE: readonly DesktopInstalledBrowser[] = [];
const MENU_WAIT_MS = 200;

let installed: Promise<readonly DesktopInstalledBrowser[]> | undefined;

/**
 * The browsers of the computer the user sits at. The first menu asks and later ones reuse the
 * answer; a menu that would have to wait opens without them.
 */
export async function readInstalledBrowsers(): Promise<readonly DesktopInstalledBrowser[]> {
  const list =
    typeof window === "undefined" ? undefined : window.desktopBridge?.listInstalledBrowsers;
  if (!list) return NONE;
  installed ??= list().catch(() => {
    installed = undefined;
    return NONE;
  });
  return Promise.race([
    installed,
    new Promise<typeof NONE>((resolve) => setTimeout(resolve, MENU_WAIT_MS, NONE)),
  ]);
}

/** The ways to open a page in a browser. A single installed browser is the default one already. */
export function browserMenuItems(
  m: M,
  integrated: boolean,
  browsers: readonly DesktopInstalledBrowser[],
): readonly ContextMenuItem<BrowserMenuAction>[] {
  if (browsers.length < 2) {
    return [
      ...(integrated
        ? [{ id: "open-in:integrated", label: m(msg("Open in integrated browser")) } as const]
        : []),
      { id: "open-in:default", label: m(msg("Open in default browser")) },
    ];
  }
  return [
    {
      id: "open-in",
      label: m(msg("Open in browser")),
      children: [
        ...(integrated
          ? [{ id: "open-in:integrated", label: m(msg("Integrated browser")) } as const]
          : []),
        { id: "open-in:default", label: m(msg("Default browser")) },
        ...browsers.map(({ id, name }, index) => ({
          id: `${INSTALLED}${id}` as const,
          label: name,
          ...(index === 0 ? { separatorBefore: true } : {}),
        })),
      ],
    },
  ];
}

/** Files every common browser shows itself; others, such as `.heic`, it would only download. */
export const isOwnBrowserFile = (path: string): boolean =>
  /\.(?:html?|pdf|apng|avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp|m4v|mp4|ogv|webm)$/i.test(path);

/** The same rows for a file, none when a browser could not show it. */
export const fileBrowserMenuItems = (
  m: M,
  path: string,
  integrated: boolean,
  browsers: readonly DesktopInstalledBrowser[],
): readonly ContextMenuItem<BrowserMenuAction>[] =>
  isOwnBrowserFile(path)
    ? browserMenuItems(m, integrated && isBrowserPreviewFile(path), browsers)
    : [];

export const isBrowserMenuAction = (action: string): action is BrowserMenuAction =>
  action.startsWith("open-in:");

/** The browser of this computer an action names, null for the default one. */
export const browserIdOf = (action: BrowserMenuAction): string | null =>
  action.startsWith(INSTALLED) ? action.slice(INSTALLED.length) : null;

/** Opens an address this computer reaches in one of its own browsers. */
export async function openInOwnBrowser(m: M, url: string, browserId: string | null): Promise<void> {
  if (browserId === null) return readLocalApi()?.shell.openExternal(url);
  const opened = await window.desktopBridge?.openInInstalledBrowser?.({ browserId, url });
  if (!opened) throw new Error(m(msg("This browser did not start. Is it still installed?")));
}
