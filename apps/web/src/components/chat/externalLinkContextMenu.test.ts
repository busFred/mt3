import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";

import { browserMenuItems, fileBrowserMenuItems } from "../../browser/browserMenu";
import { resolveExternalWebLinkHref, showExternalLinkContextMenu } from "./externalLinkContextMenu";

describe("external chat link context menu", () => {
  it.each([
    [
      "https://example.com/docs?topic=security#links",
      "https://example.com/docs?topic=security#links",
    ],
  ])("resolves the safe external web-link href for %s as %s", (href, expected) => {
    expect(resolveExternalWebLinkHref(href)).toBe(expected);
  });

  it.each([
    "javascript:alert(document.domain)",
    " \nJaVaScRiPt:alert(document.domain)",
    "/relative/path",
  ])("rejects unsafe external web-link href %s", (href) => {
    expect(resolveExternalWebLinkHref(href)).toBeNull();
  });

  const labels = (items: readonly ContextMenuItem[]): unknown[] =>
    items.map(({ label, children }) => (children ? [label, labels(children)] : label));

  it("offers the installed browsers and opens the link in the chosen one", async () => {
    const listInstalledBrowsers = vi.fn(async () => [
      { id: "firefox.desktop", name: "Firefox" },
      { id: "google-chrome.desktop", name: "Google Chrome" },
    ]);
    vi.stubGlobal("window", { desktopBridge: { listInstalledBrowsers } });
    const openExternal = vi.fn(async () => undefined);
    const shown: unknown[] = [];
    const show = (id: string) =>
      showExternalLinkContextMenu({
        href: "https://example.com/",
        position: { x: 0, y: 0 },
        showContextMenu: async (items) => {
          shown.push(labels(items));
          return id as never;
        },
        openInPreview: async () => undefined,
        openExternal,
        copyLink: async () => undefined,
        reportFailure: (_operation, cause) => {
          throw cause;
        },
      });
    await show("open-in:installed:google-chrome.desktop");
    await show("open-in:default");
    vi.unstubAllGlobals();
    expect(shown[0]).toEqual([
      ["Open in browser", ["Integrated browser", "Default browser", "Firefox", "Google Chrome"]],
      "Copy Link",
    ]);
    expect(openExternal.mock.calls).toEqual([
      ["https://example.com/", "google-chrome.desktop"],
      ["https://example.com/", null],
    ]);
    expect(listInstalledBrowsers).toHaveBeenCalledOnce();
  });

  it("needs no submenu where only the default browser is known", () => {
    expect(labels(browserMenuItems(mSource, true, []))).toEqual([
      "Open in integrated browser",
      "Open in default browser",
    ]);
    expect(labels(browserMenuItems(mSource, false, [{ id: "a", name: "A" }]))).toEqual([
      "Open in default browser",
    ]);
  });

  it("offers a file the browsers that can show it", () => {
    const rows = (path: string) =>
      labels(
        fileBrowserMenuItems(mSource, path, true, [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ]),
      );
    const own = ["Default browser", "A", "B"];
    expect(rows("docs/page.html")).toEqual([["Open in browser", ["Integrated browser", ...own]]]);
    expect(rows("docs/picture.png")).toEqual([["Open in browser", own]]);
    expect(rows("src/main.ts")).toEqual([]);
  });
});
