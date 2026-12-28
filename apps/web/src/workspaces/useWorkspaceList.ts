import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useState } from "react";

import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useClientSettings } from "../hooks/useSettings";
import { useQuietThreadShells } from "../state/entities";
import { useWorkspace, useWorkspaces } from "./data";
import {
  unreachableProjects,
  type UnreachableProject,
  workspaceMembership,
  type WorkspaceThreads,
  workspaceThreads,
} from "./members";
import { withWorkspacePin } from "./pins";
import type { Workspace } from "./types";
import { useLoadedMachines } from "./useWorkspaceProjects";
import { useWorkspaceWindow } from "./windows";

const NOTHING_AWAY: ReadonlyArray<UnreachableProject> = [];

/** Whether the user's setting lets the main window list workspaces now. */
export function useListsWorkspaces(): boolean {
  const shown = useClientSettings((settings) => settings.workspacesShown);
  const hasAny = useWorkspaces().length > 0;
  return shown === "always" || (shown === "used" && hasAny);
}

/** What the session list of this window is narrowed to: everything, or one workspace. */
export function useWorkspaceList(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  projects: ReadonlyArray<EnvironmentProject>,
) {
  const workspaceId = useWorkspaceWindow();
  const found = useWorkspace(workspaceId);
  const loadedMachines = useLoadedMachines();
  const [editing, setEditing] = useState(false);
  // A deleted workspace's window lists nothing until it closes.
  const workspace: Workspace | null =
    workspaceId === null
      ? null
      : (found ?? {
          id: workspaceId,
          name: "",
          projects: [],
          threads: new Set(),
          hidden: new Set(),
          pins: new Map(),
        });
  const threads = useQuietThreadShells(false);
  // A string, so typing in a draft does not render the list again.
  const draftProjects = useComposerDraftStore((store) =>
    workspaceId === null
      ? ""
      : Object.entries(store.draftThreadsByThreadKey)
          .filter(
            ([draftId, session]) =>
              session.promotedTo == null &&
              composerDraftHasUserContent(store.draftsByThreadKey[draftId]),
          )
          .map(([, session]) => `${session.environmentId}:${session.projectId}`)
          .toSorted()
          .join("\n"),
  );
  const listsGroup = (held: Workspace) => {
    const { has } = workspaceMembership(held, projects);
    // A session that was added alone stands in its project's folder.
    const projectsOfAdded = new Set(
      threads
        .filter(({ environmentId, id }) =>
          held.threads.has(scopedThreadKey(scopeThreadRef(environmentId, id))),
        )
        .map((thread) => `${thread.environmentId}:${thread.projectId}`),
    );
    // What a session of the workspace started can stand under "No project" too, and so can a draft.
    const projectsInUse = new Set([
      ...projectsOfAdded,
      ...workspaceThreads(held, threads, projects).shown.map(
        (thread) => `${thread.environmentId}:${thread.projectId}`,
      ),
      ...draftProjects.split("\n"),
    ]);
    return (group: SidebarProjectSnapshot) =>
      group.memberProjects.some(has) ||
      group.memberProjectRefs.some((ref) =>
        (group.isScratch === true ? projectsInUse : projectsOfAdded).has(
          `${ref.environmentId}:${ref.projectId}`,
        ),
      );
  };
  return {
    workspaceId,
    workspace,
    editing,
    setEditing,
    projectGroups: workspace === null ? groups : groups.filter(listsGroup(workspace)),
    threadsOf: (
      threads: ReadonlyArray<EnvironmentThreadShell>,
    ): WorkspaceThreads<EnvironmentThreadShell> => {
      if (workspace === null) return { shown: threads, hidden: [] };
      const { shown, hidden } = workspaceThreads(workspace, threads, projects);
      const pinnedHere = (thread: EnvironmentThreadShell) => withWorkspacePin(workspace, thread);
      return { shown: shown.map(pinnedHere), hidden: hidden.map(pinnedHere) };
    },
    unreachable:
      workspace === null ? NOTHING_AWAY : unreachableProjects(workspace, projects, loadedMachines),
  };
}
