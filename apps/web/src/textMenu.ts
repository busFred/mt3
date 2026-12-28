import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { getMessages } from "gt-react";

import { showContextMenuFallback } from "./contextMenuFallback";
import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { useThreadPopoutStore } from "./threadPopoutStore";

interface TextMenuRows {
  readonly items: readonly ContextMenuItem[];
  readonly onPick: (id: string) => void;
}

let draws = false;
let added: (TextMenuRows & { readonly at: number }) | null = null;

/**
 * Adds rows under the menu that a right-click on text is about to open. False where the app does not
 * draw that menu, so the caller has to open one of its own.
 */
export function addToTextMenu(rows: TextMenuRows): boolean {
  if (draws) added = { ...rows, at: performance.now() };
  return draws;
}

/**
 * Draws the desktop app's own menu of text fields, links and pictures in the VS Code-like layout, so
 * every right-click menu there looks the same. What is chosen runs in the desktop app, once the
 * field has the focus back.
 */
export function startTextMenu(): void {
  const bridge = window.desktopBridge;
  if (!bridge?.onTextMenu || !bridge.setDrawsTextMenu) return;
  bridge.onTextMenu(async ({ menuId, items, position, source, threadPopoutName }) => {
    const m = await getMessages();
    const popout = useThreadPopoutStore
      .getState()
      .popouts.find(({ name }) => name === threadPopoutName);
    const own = added && performance.now() - added.at < 1_000 ? added : null;
    added = null;
    if (threadPopoutName !== null && !popout) return;
    const itemId = await showContextMenuFallback(
      own
        ? [
            ...items,
            ...own.items.map((item, index) =>
              index === 0 ? { ...item, separatorBefore: true } : item,
            ),
          ]
        : items,
      position,
      source,
      m,
      undefined,
      popout?.window ?? window,
    );
    if (own?.items.some(({ id }) => id === itemId)) own.onPick(itemId!);
    else if (itemId !== null) await bridge.chooseFromTextMenu?.({ menuId, itemId });
  });
  const tell = () => {
    const next = getClientSettings().layoutMode === "vscode";
    if (next === draws) return;
    draws = next;
    void bridge.setDrawsTextMenu?.(next);
  };
  tell();
  subscribeClientSettings(tell);
}
