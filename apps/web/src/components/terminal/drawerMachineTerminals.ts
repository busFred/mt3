import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { nextTerminalId } from "@t3tools/shared/terminalLabels";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import { useGT, useMessages } from "gt-react";

import { focusTerminal } from "../../lib/terminalFocus";
import { randomUUID } from "../../lib/utils";
import { machineTerminalsRef } from "../../machineTerminals";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useEnvironments } from "../../state/environments";
import { readEnvironmentScope } from "../../state/session";
import {
  knownTerminalSessionsAtom,
  useMachineTerminalSessions,
} from "../../state/terminalSessions";
import {
  type DrawerMachineTerminal,
  selectThreadTerminalUiState,
  type ThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../../terminalUiStateStore";
import { MAX_TERMINALS_PER_GROUP } from "../../types";
import { openTerminalIds } from "./threadDrawer";

/** An id for a new terminal of a machine's own. Several apps use one machine, so its number is only a name. */
export function nextMachineTerminalId(environmentId: EnvironmentId): string {
  const threadRef = machineTerminalsRef(environmentId);
  const known = appAtomRegistry.get(knownTerminalSessionsAtom(environmentId, threadRef.threadId));
  return nextTerminalId(
    [...(known ?? []).map(({ target }) => target.terminalId), ...openTerminalIds(threadRef)],
    randomUUID(),
  );
}

/** The owner of a drawer's terminal: the chat, or the other machine it runs on. */
export function drawerTerminalOwner(
  { machineTerminals }: ThreadTerminalUiState,
  chatRef: ScopedThreadRef,
  terminalId: string,
): ScopedThreadRef {
  const machine = machineTerminals?.[terminalId];
  return machine ? machineTerminalsRef(machine.environmentId) : chatRef;
}

/** The chat whose drawer has a machine's own terminal, and where that runs. */
export function drawerWithMachineTerminal(terminalId: string) {
  const { terminalUiStateByThreadKey } = useTerminalUiStateStore.getState();
  for (const [threadKey, { machineTerminals }] of Object.entries(terminalUiStateByThreadKey)) {
    const machine = machineTerminals?.[terminalId];
    const chatRef = machine && parseScopedThreadKey(threadKey);
    if (chatRef) return { chatRef, machine };
  }
  return null;
}

/** Its viewport starts the shell, as it does again when the machine's server has restarted. */
export function addMachineTerminalToDrawer(
  chatRef: ScopedThreadRef,
  { environmentId, cwd }: DrawerMachineTerminal,
  place: "newTerminal" | "splitTerminal" | "splitTerminalVertical" = "newTerminal",
) {
  const terminalId = nextMachineTerminalId(environmentId);
  const drawer = useTerminalUiStateStore.getState();
  drawer[place](chatRef, terminalId, { environmentId, cwd });
  focusTerminal(chatRef, terminalId);
}

/** Splits the drawer's active terminal if it is another machine's, on that machine. */
export function splitDrawerMachineTerminal(
  chatRef: ScopedThreadRef,
  direction: "horizontal" | "vertical",
): boolean {
  const { activeTerminalId, terminalGroups, machineTerminals } = selectThreadTerminalUiState(
    useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
    chatRef,
  );
  const machine = machineTerminals?.[activeTerminalId];
  if (!machine) return false;
  const group = terminalGroups.find(({ terminalIds }) => terminalIds.includes(activeTerminalId));
  if (
    (group?.terminalIds.length ?? 0) < MAX_TERMINALS_PER_GROUP &&
    readEnvironmentScope(machine.environmentId, AuthTerminalOperateScope)
  )
    addMachineTerminalToDrawer(
      chatRef,
      machine,
      direction === "vertical" ? "splitTerminalVertical" : "splitTerminal",
    );
  return true;
}

export interface DrawerMachineTerminalView {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly label: string;
  /** Said beside the label. */
  readonly notice: string | null;
  readonly isRunning: boolean;
}

/** What a drawer shows of its terminals on other machines, by terminal id. */
export function useDrawerMachineTerminals({
  machineTerminals,
}: ThreadTerminalUiState): ReadonlyMap<string, DrawerMachineTerminalView> {
  const gt = useGT();
  const m = useMessages();
  const terminals = Object.entries(machineTerminals ?? {});
  const sessions = useMachineTerminalSessions(
    [...new Set(terminals.map(([, { environmentId }]) => environmentId))].toSorted(),
  );
  const { presentationById } = useEnvironments();
  return new Map(
    terminals.map(([terminalId, { environmentId, cwd }]) => {
      const summary =
        sessions.find(
          ({ target }) =>
            target.terminalId === terminalId && target.environmentId === environmentId,
        )?.state.summary ?? null;
      const presentation = presentationById.get(environmentId);
      const machine = presentation?.entry.target.label;
      const label = [
        resolveTerminalSessionLabel(terminalId, summary, m),
        ...(machine === undefined ? [] : [machine]),
      ].join(" · ");
      return [
        terminalId,
        {
          threadRef: machineTerminalsRef(environmentId),
          cwd,
          label,
          notice: presentation?.connection.phase === "connected" ? null : gt`not connected`,
          isRunning: summary?.hasRunningSubprocess === true,
        },
      ];
    }),
  );
}
