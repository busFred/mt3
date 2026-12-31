import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { Fragment, useState } from "react";

import { resolveSidebarStatusDot, SidebarRowEnd } from "../components/sidebar/SidebarStatusDot";
import {
  type SessionShelfPreferences,
  SessionShelfBar,
} from "../components/sidebar/SidebarSessionShelves";
import {
  sidebarHeadingClassName,
  SidebarProjectStrip,
  sidebarRowClassName,
} from "../components/sidebar/SidebarSectionLine";
import { cn } from "~/lib/utils";
import { editWorkspace } from "./data";
import type { UnreachableProject } from "./members";
import type { WorkspaceId } from "./types";
import { AwayProjectIcon } from "./WorkspaceDialog";

/** The threads hidden in this workspace, only there while something is. */
export function HiddenShelf({
  workspaceId,
  threads,
  openThreadKey,
  preferences,
}: {
  readonly workspaceId: WorkspaceId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly openThreadKey: string | null;
  readonly preferences: SessionShelfPreferences;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  if (threads.length === 0) return null;
  return (
    <SessionShelfBar
      shelf="hidden"
      label={gt({ context: "sidebar section, threads hidden in this workspace" })`Hidden`}
      preferences={preferences}
      count={threads.length}
      expanded={expanded}
      holdsOpen={
        !expanded &&
        threads.some(
          (thread) =>
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) === openThreadKey,
        )
      }
      onToggle={() => setExpanded((value) => !value)}
    >
      {threads.map((thread) => {
        const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
        return (
          <li
            key={threadKey}
            className="relative flex items-start gap-2 py-1.25 ps-6.5 pe-2.5 text-sm leading-4.5 font-medium"
          >
            <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" dir="auto">
              {thread.title}
            </span>
            <SidebarRowEnd dot={resolveSidebarStatusDot(thread, false)} />
            <button
              type="button"
              aria-label={gt`Show ${{ title: thread.title }} in this workspace again`}
              className="shrink-0 cursor-pointer rounded-sm px-1 outline-none hover:underline focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
              onClick={() => editWorkspace(workspaceId, { kind: "showThread", threadKey })}
            >
              <T context="verb, show the thread again">Show</T>
            </button>
          </li>
        );
      })}
    </SessionShelfBar>
  );
}

/** Projects of the workspace that are only on machines this computer is not connected to. */
export function UnreachableProjects({
  projects,
}: {
  readonly projects: ReadonlyArray<UnreachableProject>;
}) {
  const navigate = useNavigate();
  return projects.map(({ project, machine }) => (
    <Fragment key={`workspace-away:${project.key}`}>
      <li
        className={cn(
          sidebarHeadingClassName("project", true),
          "flex h-7.5 items-center gap-1.5 bg-sidebar-project ps-6 pe-1.5 text-sm font-semibold text-sidebar-muted-foreground",
        )}
      >
        <AwayProjectIcon name={project.name} />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {project.name}
        </span>
      </li>
      <li
        className={cn(
          sidebarRowClassName(1),
          "flex items-center gap-2 py-1.25 ps-7.75 pe-2.5 text-xs text-sidebar-muted-foreground",
        )}
      >
        <SidebarProjectStrip />
        <span className="min-w-0 flex-1">
          {machine === null ? (
            <T>Not found any more</T>
          ) : (
            <T>
              On <Var>{machine.label}</Var>, not connected
            </T>
          )}
        </span>
        {machine === null ? null : (
          <button
            type="button"
            className="shrink-0 cursor-pointer rounded-sm px-1 font-semibold text-sidebar-foreground outline-none hover:underline focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11"
            onClick={() => void navigate({ to: "/settings/connections" })}
          >
            <T context="verb, connect to the machine">Connect</T>
          </button>
        )}
      </li>
    </Fragment>
  ));
}
