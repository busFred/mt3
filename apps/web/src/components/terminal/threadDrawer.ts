import { AuthTerminalReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";

import { randomUUID } from "../../lib/utils";
import { isMachineTerminals } from "../../machineTerminals";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { knownTerminalSessionsAtom } from "../../state/terminalSessions";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { closingTerminalIds } from "./closingTerminals";

/** The terminals a thread has in its tabs. For a machine's own, also those below any chat. */
export const openTerminalIds = (threadRef: ScopedThreadRef): ReadonlyArray<string> => [
  ...selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  ).surfaces.flatMap((surface) => (surface.kind === "terminal" ? surface.terminalIds : [])),
  ...(isMachineTerminals(threadRef)
    ? Object.values(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).flatMap(
        ({ machineTerminals = {} }) =>
          Object.keys(machineTerminals).filter(
            (id) => machineTerminals[id]?.environmentId === threadRef.environmentId,
          ),
      )
    : []),
];

/**
 * Opens or closes the drawer below a thread's chat. An empty one starts with a shell that already
 * runs in no tab, or a new one: two places with one name would end each other's shell.
 */
export function setDrawerOpen(threadRef: ScopedThreadRef, open: boolean): void {
  const drawer = useTerminalUiStateStore.getState();
  const { terminalIds } = selectThreadTerminalUiState(drawer.terminalUiStateByThreadKey, threadRef);
  if (!open || terminalIds.length > 0) {
    drawer.setTerminalOpen(threadRef, open);
    return;
  }
  const sessions = appAtomRegistry.get(
    knownTerminalSessionsAtom(threadRef.environmentId, threadRef.threadId),
  );
  const running = (sessions ?? []).map(({ target }) => target.terminalId);
  const taken = [...openTerminalIds(threadRef), ...closingTerminalIds(threadRef)];
  const canReuse =
    sessions !== null && readEnvironmentScope(threadRef.environmentId, AuthTerminalReadScope);
  const terminalId =
    running.find((id) => !taken.includes(id)) ??
    nextTerminalId([...running, ...taken], canReuse ? undefined : randomUUID());
  drawer.ensureTerminal(threadRef, terminalId, { open: true });
}
