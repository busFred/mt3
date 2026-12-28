import { getMessages } from "gt-react";

import { showContextMenuFallback } from "./contextMenuFallback";
import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { useThreadPopoutStore } from "./threadPopoutStore";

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
    if (threadPopoutName !== null && !popout) return;
    const itemId = await showContextMenuFallback(
      items,
      position,
      source,
      m,
      undefined,
      popout?.window ?? window,
    );
    if (itemId !== null) await bridge.chooseFromTextMenu?.({ menuId, itemId });
  });
  let draws = false;
  const tell = () => {
    const next = getClientSettings().layoutMode === "vscode";
    if (next === draws) return;
    draws = next;
    void bridge.setDrawsTextMenu?.(next);
  };
  tell();
  subscribeClientSettings(tell);
}
