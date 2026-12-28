import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { getClientSettings } from "../hooks/useSettings";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { loadedVscodeLayout } from "../vscodeLayout";

/** Where a window shows terminals: in its own bar in the VS Code-like layout, else below a thread. */
const drawerRefOf = (threadRef: ScopedThreadRef | null, view: Window) =>
  (getClientSettings().layoutMode === "vscode"
    ? loadedVscodeLayout()?.viewTerminalBar(view)
    : undefined) ?? threadRef;

/** Whether a window that is on this thread shows its terminals. */
export const isTerminalOpen = (
  threadRef: ScopedThreadRef | null,
  view: Window = window,
): boolean => {
  const { terminalUiStateByThreadKey } = useTerminalUiStateStore.getState();
  return selectThreadTerminalUiState(terminalUiStateByThreadKey, drawerRefOf(threadRef, view))
    .terminalOpen;
};
