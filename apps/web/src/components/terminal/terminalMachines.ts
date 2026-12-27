import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { useGT } from "gt-react";

import { readProjects, useProjects } from "../../state/entities";
import {
  type EnvironmentPresentation,
  readEnvironments,
  readPrimaryEnvironmentId,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { projectCopyOn } from "../../workspaces/sameProject";

interface MachineInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  readonly connected: boolean;
  /** Whether this connection may run terminals there. The machine checks it again. */
  readonly allowed: boolean;
  /** Null when the machine did not say, as an older server does not. */
  readonly homeDirectory: string | null;
}

export type TerminalMachine = Pick<MachineInput, "environmentId" | "label" | "kind"> &
  (
    | { readonly start: "chat"; readonly cwd: null }
    | { readonly start: "project" | "home"; readonly cwd: string }
    | { readonly start: "offline" | "denied" | "outdated"; readonly cwd: null }
  );

/**
 * The machines a terminal can open on and the folder it starts in: `first`, then the others that
 * can, then those that cannot now. A machine with a copy of the project starts there.
 */
export function terminalMachines(input: {
  readonly machines: ReadonlyArray<MachineInput>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** The chat's own project, and whether its folder can have a terminal. */
  readonly project: EnvironmentProject | null;
  readonly chatEnvironmentId: EnvironmentId | null;
  readonly first: EnvironmentId | null;
}): ReadonlyArray<TerminalMachine> {
  const { project, chatEnvironmentId, first } = input;
  const rows = input.machines.map(
    ({ environmentId, label, kind, connected, allowed, homeDirectory }): TerminalMachine => {
      const machine = { environmentId, label, kind };
      if (!connected) return { ...machine, start: "offline", cwd: null };
      if (!allowed) return { ...machine, start: "denied", cwd: null };
      if (project !== null && environmentId === chatEnvironmentId)
        return { ...machine, start: "chat", cwd: null };
      const copy = project ? projectCopyOn(input.projects, project, environmentId) : undefined;
      if (copy) return { ...machine, start: "project", cwd: copy.workspaceRoot };
      return homeDirectory === null
        ? { ...machine, start: "outdated", cwd: null }
        : { ...machine, start: "home", cwd: homeDirectory };
    },
  );
  const rank = (row: TerminalMachine) =>
    row.environmentId === first ? 0 : canStartTerminal(row) ? 1 : 2;
  return rows.toSorted(
    (left, right) => rank(left) - rank(right) || left.label.localeCompare(right.label),
  );
}

export const canStartTerminal = ({ start }: Pick<TerminalMachine, "start">) =>
  start === "chat" || start === "project" || start === "home";

interface ChatOfTerminals {
  readonly environmentId: EnvironmentId;
  readonly project: EnvironmentProject | null;
}

const machinesFor = (
  chat: ChatOfTerminals | null,
  environments: ReadonlyArray<EnvironmentPresentation>,
  primaryEnvironmentId: EnvironmentId | null,
  projects: ReadonlyArray<EnvironmentProject>,
  isAllowed: (environmentId: EnvironmentId) => boolean,
) =>
  terminalMachines({
    machines: environments.map(({ environmentId, label, connection, serverConfig }) => ({
      environmentId,
      label,
      kind: resolveEnvironmentMachineKind(serverConfig),
      connected: connection.phase === "connected" && serverConfig !== null,
      allowed: isAllowed(environmentId),
      homeDirectory: serverConfig?.homeDirectory ?? null,
    })),
    projects,
    project: chat?.project ?? null,
    chatEnvironmentId: chat?.environmentId ?? null,
    first: chat?.environmentId ?? primaryEnvironmentId,
  });

export function useTerminalMachines(chat: ChatOfTerminals | null): ReadonlyArray<TerminalMachine> {
  const { environments } = useEnvironments();
  const allowed = useEnvironmentsWithScope(environments, AuthTerminalOperateScope);
  return machinesFor(chat, environments, usePrimaryEnvironmentId(), useProjects(), (id) =>
    allowed.has(id),
  );
}

export const readTerminalMachines = (
  chat: ChatOfTerminals | null,
): ReadonlyArray<TerminalMachine> =>
  machinesFor(chat, readEnvironments(), readPrimaryEnvironmentId(), readProjects(), (id) =>
    readEnvironmentScope(id, AuthTerminalOperateScope),
  );

/** The machine a new terminal starts on when none is picked: the chat's, or without one the first. */
export const defaultTerminalMachine = (
  machines: ReadonlyArray<TerminalMachine>,
  chatEnvironmentId: EnvironmentId | null,
): TerminalMachine | undefined =>
  machines.find(
    (machine) =>
      canStartTerminal(machine) &&
      (chatEnvironmentId === null || machine.environmentId === chatEnvironmentId),
  );

/** What a row says beside the machine's name: where the terminal starts, or why it cannot. */
export function useTerminalStartLabel() {
  const gt = useGT();
  return ({ start }: Pick<TerminalMachine, "start">): string => {
    switch (start) {
      case "chat":
        return gt`this chat's folder`;
      case "project":
        return gt`same project`;
      case "home":
        return gt`home folder`;
      case "offline":
        return gt`not connected`;
      case "denied":
        return gt`no terminal access`;
      case "outdated":
        return gt`needs a T3 Code update`;
    }
  };
}
