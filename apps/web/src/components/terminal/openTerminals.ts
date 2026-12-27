import { AuthTerminalReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";

import { randomUUID } from "../../lib/utils";
import { isMachineTerminals } from "../../machineTerminals";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentScope } from "../../state/session";
import { knownTerminalSessionsAtom } from "../../state/terminalSessions";
import { placesOfOwner, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { closingTerminalIds } from "./closingTerminals";

/** The terminals a thread or a machine has in this app: in its tabs, below a chat or in a window's bar. */
export const openTerminalIds = (threadRef: ScopedThreadRef): ReadonlyArray<string> => [
  ...selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  ).surfaces.flatMap((surface) => (surface.kind === "terminal" ? surface.terminalIds : [])),
  ...placesOfOwner(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, threadRef).map(
    ({ terminalId }) => terminalId,
  ),
];

/** An id for a new terminal: two places with one name would end each other's shell. */
export function newTerminalId(threadRef: ScopedThreadRef): string {
  const sessions = appAtomRegistry.get(
    knownTerminalSessionsAtom(threadRef.environmentId, threadRef.threadId),
  );
  // Server lists lag and colliding ids share a PTY; without read access, suffix ids to avoid unseen sessions.
  const canReuse =
    sessions !== null &&
    // Several apps use a machine's own terminals, so there a number is only a name.
    !isMachineTerminals(threadRef) &&
    readEnvironmentScope(threadRef.environmentId, AuthTerminalReadScope);
  return nextTerminalId(
    [
      ...(sessions ?? []).map(({ target }) => target.terminalId),
      ...openTerminalIds(threadRef),
      ...closingTerminalIds(threadRef),
    ],
    canReuse ? undefined : randomUUID(),
  );
}
