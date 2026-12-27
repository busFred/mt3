import type { AnyRouter } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { getClientSettings } from "./hooks/useSettings";
import { loadedVscodeLayout } from "./vscodeLayout";

type DoneAction = "settle" | "snooze" | "archive";

/** Whether the user's own action also closes the session's tab. An archived one cannot stay open. */
export function closesSessionTab(action: DoneAction) {
  if (!loadedVscodeLayout()) return false;
  const settings = getClientSettings();
  if (settings.layoutMode !== "vscode") return false;
  if (action === "archive") return true;
  return action === "settle" ? settings.closeTabOnSettle : settings.closeTabOnSnooze;
}

/** Closes the tab if the settings say so, and returns what puts it back. */
export async function closeDoneSessionTab(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  action: DoneAction,
) {
  const layout = closesSessionTab(action) ? loadedVscodeLayout() : undefined;
  if (!layout || !(await layout.closeThreadChat(router, threadRef))) return () => {};
  return () => void layout.reopenThreadChat(router, threadRef);
}
