import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AnyRouter } from "@tanstack/react-router";

import { getClientSettings } from "../hooks/useSettings";
import { buildThreadRouteParams } from "../threadRoutes";
import { loadVscodeLayout } from "../vscodeLayout";
import { openWorkspaceWhenReady } from "../workspaces/windows";

/** Opens a session the tray window lists in the window it belongs to. */
export async function openTraySession(
  router: AnyRouter,
  { threadKey, workspaceIds }: { threadKey: string; workspaceIds: ReadonlyArray<string> },
): Promise<void> {
  const threadRef = parseScopedThreadKey(threadKey);
  if (threadRef === null) return;
  // One that was deleted meanwhile is passed over.
  for (const id of workspaceIds) {
    if (!(await openWorkspaceWhenReady(id))) continue;
    const { layout } = await loadVscodeLayout();
    return void layout.showChatInSpace(router, id, threadRef);
  }
  void window.desktopBridge?.openFromTray?.({ kind: "app" });
  if (getClientSettings().layoutMode === "vscode") {
    const { layout } = await loadVscodeLayout();
    return void layout.showChatInSpace(router, null, threadRef);
  }
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(threadRef),
  });
}
