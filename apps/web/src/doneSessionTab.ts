import type { AnyRouter } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { getClientSettings } from "./hooks/useSettings";
import { loadedVscodeLayout } from "./vscodeLayout";

type DoneAction = "settle" | "snooze" | "archive";

const hasSessionTabs = () =>
  loadedVscodeLayout() !== undefined && getClientSettings().layoutMode === "vscode";

/** Whether the user's own action also closes the session's tab. */
export function closesSessionTab(action: DoneAction) {
  if (!hasSessionTabs()) return false;
  const settings = getClientSettings();
  if (action === "archive") return settings.closeTabOnArchive;
  return action === "settle" ? settings.closeTabOnSettle : settings.closeTabOnSnooze;
}

/** Whether the tab goes on showing a session that was archived. */
export const keepsArchivedSessionTab = () => hasSessionTabs() && !closesSessionTab("archive");

/** Closes the tab if the settings say so, and returns what puts it back. */
export async function closeDoneSessionTab(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  action: DoneAction,
) {
  const layout = closesSessionTab(action) ? loadedVscodeLayout() : undefined;
  const reopen = await layout?.closeThreadChat(router, threadRef);
  return () => void reopen?.();
}
