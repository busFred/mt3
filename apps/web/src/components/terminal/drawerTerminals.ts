import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { projectScriptCwd, projectScriptRuntimeEnv } from "@t3tools/shared/projectScripts";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import { useGT, useMessages } from "gt-react";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore } from "../../composerDraftStore";
import { focusTerminal } from "../../lib/terminalFocus";
import { isMachineTerminals, machineTerminalsRef } from "../../machineTerminals";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readProject,
  readThreadShell,
  useProjects,
  useQuietThreadShellsOf,
} from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { knownTerminalSessionsAtom, useTerminalSessionsOf } from "../../state/terminalSessions";
import { terminalBarName } from "../../terminalBar";
import {
  barTerminalId,
  drawerTerminalOf,
  placesOfOwner,
  selectThreadTerminalUiState,
  type TerminalOfOwner,
  type ThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../../terminalUiStateStore";
import { MAX_TERMINALS_PER_GROUP } from "../../types";
import { newTerminalId } from "./openTerminals";
import {
  defaultTerminalMachine,
  readTerminalMachines,
  type TerminalMachine,
} from "./terminalMachines";
import type { TerminalLaunchLocation } from "./useThreadTerminalActions";

type DrawerPlacement = "newTerminal" | "splitTerminal" | "splitTerminalVertical";

/**
 * Puts a terminal in a drawer, below its chat or in a window's bar, and shows it. One that is
 * there already is only shown, in the folder that is given if any, and one of another bar leaves
 * that. Its id in the drawer.
 */
export function placeInDrawer(
  drawerRef: ScopedThreadRef,
  terminal: TerminalOfOwner,
  {
    how = "newTerminal",
    ...location
  }: { how?: DrawerPlacement } & Partial<TerminalLaunchLocation> = {},
): string {
  const { threadRef, terminalId } = terminal;
  const drawers = useTerminalUiStateStore.getState();
  const drawerKey = scopedThreadKey(drawerRef);
  const isBar = terminalBarName(drawerRef) !== null;
  const places = placesOfOwner(drawers.terminalUiStateByThreadKey, threadRef).filter(
    (place) => place.terminalId === terminalId,
  );
  const isOwn = scopedThreadKey(threadRef) === drawerKey;
  const owner = isOwn ? undefined : { ...threadRef, terminalId, ...location };
  const here = places.find((place) => scopedThreadKey(place.drawerRef) === drawerKey);
  if (here) {
    drawers.ensureTerminal(drawerRef, here.id, {
      open: true,
      ...(location.cwd === undefined ? {} : { owner }),
    });
    return here.id;
  }
  if (isBar) for (const place of places) drawers.closeTerminal(place.drawerRef, place.id);
  const id = isBar ? barTerminalId(terminal) : terminalId;
  drawers[how](drawerRef, id, owner);
  return id;
}

/** The folder a chat's terminals start in. Null while it has no project here. */
function readChatFolder(threadRef: ScopedThreadRef): TerminalLaunchLocation | null {
  const { environmentId } = threadRef;
  const chat =
    readThreadShell(threadRef) ?? useComposerDraftStore.getState().getDraftSessionByRef(threadRef);
  const project = chat && readProject(scopeProjectRef(environmentId, chat.projectId));
  if (!project) return null;
  const { worktreePath } = chat;
  return {
    cwd: projectScriptCwd({ project: { cwd: project.workspaceRoot }, worktreePath }),
    worktreePath,
  };
}

/** Its viewport starts the shell, as it does again when the machine's server has restarted. */
function startIn(
  drawerRef: ScopedThreadRef,
  threadRef: ScopedThreadRef,
  options: Parameters<typeof placeInDrawer>[2],
) {
  const terminalId = newTerminalId(threadRef);
  focusTerminal(drawerRef, placeInDrawer(drawerRef, { threadRef, terminalId }, options));
}

/** Starts a terminal on one of the machines that a list for this chat, or for no chat, has. */
export function startTerminalOn(
  drawerRef: ScopedThreadRef,
  chatRef: ScopedThreadRef | null,
  { environmentId, start, cwd }: TerminalMachine,
): void {
  const folder = start === "chat" && chatRef !== null ? readChatFolder(chatRef) : null;
  if (folder !== null) startIn(drawerRef, chatRef!, folder);
  else if (cwd !== null) startIn(drawerRef, machineTerminalsRef(environmentId), { cwd });
}

const readMachinesFor = (chatRef: ScopedThreadRef | null) => {
  const chat =
    chatRef &&
    (readThreadShell(chatRef) ?? useComposerDraftStore.getState().getDraftSessionByRef(chatRef));
  return readTerminalMachines(
    chatRef && {
      environmentId: chatRef.environmentId,
      project: chat && readProject(scopeProjectRef(chatRef.environmentId, chat.projectId)),
    },
  );
};

/** Starts a terminal where **Terminal** in a group's "+" menu does. */
export function startDefaultTerminal(
  drawerRef: ScopedThreadRef,
  chatRef: ScopedThreadRef | null,
): void {
  const machine = defaultTerminalMachine(
    readMachinesFor(chatRef),
    chatRef && chatRef.environmentId,
  );
  if (machine) startTerminalOn(drawerRef, chatRef, machine);
}

/** Splits a drawer's active terminal: the new one has the same owner and folder. */
export function splitDrawerTerminal(
  drawerRef: ScopedThreadRef,
  direction: "horizontal" | "vertical",
): void {
  const drawer = selectThreadTerminalUiState(
    useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
    drawerRef,
  );
  const { activeTerminalId, terminalGroups, owners } = drawer;
  const group = terminalGroups.find(({ terminalIds }) => terminalIds.includes(activeTerminalId));
  if (group === undefined || group.terminalIds.length >= MAX_TERMINALS_PER_GROUP) return;
  const { threadRef, terminalId } = drawerTerminalOf(drawer, drawerRef, activeTerminalId);
  if (!readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope)) return;
  const { cwd, worktreePath = null } = owners?.[activeTerminalId] ?? {};
  const summary = appAtomRegistry
    .get(knownTerminalSessionsAtom(threadRef.environmentId, threadRef.threadId))
    ?.find(({ target }) => target.terminalId === terminalId)?.state.summary;
  const folder = cwd !== undefined ? { cwd, worktreePath } : (summary ?? readChatFolder(threadRef));
  if (!folder) return;
  startIn(drawerRef, threadRef, {
    how: direction === "vertical" ? "splitTerminalVertical" : "splitTerminal",
    cwd: folder.cwd,
    ...(isMachineTerminals(threadRef) ? {} : { worktreePath: folder.worktreePath }),
  });
}

/** What a drawer shows of a terminal that is not its own thread's. */
export interface DrawerTerminalView extends TerminalOfOwner {
  /** Null until its chat's folder is known. */
  readonly launch:
    | (TerminalLaunchLocation & { readonly runtimeEnv: Record<string, string> })
    | null;
  readonly label: string;
  /** Said beside the label. */
  readonly notice: string | null;
  /** Whose it is and where it runs. */
  readonly hint: string;
  readonly isRunning: boolean;
  readonly canOperate: boolean;
}

/** The terminals of a drawer that have an owner of their own, by the drawer's ids. */
export function useDrawerTerminals(
  drawerRef: ScopedThreadRef,
  drawer: ThreadTerminalUiState,
): ReadonlyMap<string, DrawerTerminalView> {
  const gt = useGT();
  const m = useMessages();
  const terminals = Object.entries(drawer.owners ?? {}).map(([id, owner]) => ({
    id,
    ...drawerTerminalOf(drawer, drawerRef, id),
    cwd: owner.cwd,
    worktreePath: owner.worktreePath,
  }));
  const refs = new Map(
    terminals
      .map(({ threadRef }) => [scopedThreadKey(threadRef), threadRef] as const)
      .toSorted(([left], [right]) => left.localeCompare(right)),
  );
  const chats = [...refs.values()].filter((ref) => !isMachineTerminals(ref));
  const sessions = useTerminalSessionsOf([...refs.keys()]);
  const shells = useQuietThreadShellsOf(chats);
  const drafts = useComposerDraftStore(
    useShallow((store) => chats.map((ref) => store.getDraftSessionByRef(ref))),
  );
  const projects = useProjects();
  const { environments, presentationById } = useEnvironments();
  const operable = useEnvironmentsWithScope(environments, AuthTerminalOperateScope);
  const ownerOf = (threadRef: ScopedThreadRef) => {
    const index = chats.findIndex((ref) => scopedThreadKey(ref) === scopedThreadKey(threadRef));
    const chat = shells[index] ?? drafts[index] ?? null;
    const project = chat
      ? projects.find(
          ({ id, environmentId }) =>
            id === chat.projectId && environmentId === threadRef.environmentId,
        )
      : undefined;
    return { chat, title: shells[index]?.title, project };
  };
  return new Map(
    terminals.map(({ id, threadRef, terminalId, cwd, worktreePath }) => {
      const { environmentId } = threadRef;
      const summary =
        sessions.find(
          ({ target }) =>
            target.terminalId === terminalId &&
            target.threadId === threadRef.threadId &&
            target.environmentId === environmentId,
        )?.state.summary ?? null;
      const presentation = presentationById.get(environmentId);
      const isMachines = isMachineTerminals(threadRef);
      const { chat, title, project } = ownerOf(threadRef);
      const place =
        worktreePath !== undefined
          ? worktreePath
          : summary
            ? summary.worktreePath
            : (chat?.worktreePath ?? null);
      const projectCwd = project && { cwd: project.workspaceRoot };
      const startsIn =
        cwd ??
        summary?.cwd ??
        (projectCwd && projectScriptCwd({ project: projectCwd, worktreePath: place }));
      const name = resolveTerminalSessionLabel(terminalId, summary, m);
      const machine = presentation?.entry.target.label;
      const label = isMachines && machine !== undefined ? `${name} · ${machine}` : name;
      return [
        id,
        {
          threadRef,
          terminalId,
          label,
          hint: [label, title, project?.title, startsIn].filter(Boolean).join(" · "),
          notice: presentation?.connection.phase === "connected" ? null : gt`not connected`,
          isRunning: summary?.hasRunningSubprocess === true,
          canOperate: operable.has(environmentId),
          launch:
            startsIn === undefined || (!isMachines && projectCwd === undefined)
              ? null
              : {
                  cwd: startsIn,
                  worktreePath: isMachines ? null : place,
                  runtimeEnv: projectCwd
                    ? projectScriptRuntimeEnv({ project: projectCwd, worktreePath: place })
                    : {},
                },
        },
      ];
    }),
  );
}
