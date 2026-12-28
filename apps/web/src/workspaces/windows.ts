import { createContext, use } from "react";

import { getClientSettings } from "../hooks/useSettings";
import { loadedVscodeLayout, loadVscodeLayout } from "../vscodeLayout";
import { areWorkspacesLoaded, areWorkspacesOff, readWorkspace, subscribeWorkspaces } from "./data";
import type { WorkspaceId } from "./types";

/** The workspace a window belongs to, also one dragged out of it. Null in the main window. */
export const WorkspaceWindowContext = createContext<WorkspaceId | null>(null);

export const useWorkspaceWindow = (): WorkspaceId | null => use(WorkspaceWindowContext);

/** Opens the workspace's window, or brings it forward. Only where `threadPopoutsSupported`. */
export function openWorkspaceWindow(id: WorkspaceId): void {
  loadedVscodeLayout()?.showWorkspaceWindow(id);
}

const workspacesLoaded = (): Promise<void> =>
  new Promise((resolve) => {
    if (areWorkspacesLoaded()) return resolve();
    const stop = subscribeWorkspaces(() => {
      if (!areWorkspacesLoaded()) return;
      stop();
      resolve();
    });
  });

/**
 * As `openWorkspaceWindow`, for a request from outside the page, which can arrive while the app
 * still starts. False when there is no such workspace, or the layout has none.
 */
export async function openWorkspaceWhenReady(id: WorkspaceId): Promise<boolean> {
  if (getClientSettings().layoutMode !== "vscode") return false;
  await Promise.all([loadVscodeLayout(), workspacesLoaded()]);
  if (areWorkspacesOff() || readWorkspace(id) === null) return false;
  openWorkspaceWindow(id);
  return true;
}
