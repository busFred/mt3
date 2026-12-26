import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { type M, msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, EllipsisIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import {
  mostUrgentSidebarDot,
  resolveSidebarStatusDot,
  SidebarDot,
  type SidebarStatusDot,
  SidebarDottedIcon,
} from "../components/sidebar/SidebarStatusDot";
import { toastManager } from "../components/ui/toast";
import { contextMenuSourceOf } from "../contextMenuSource";
import { readLocalApi } from "../localApi";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { deleteWorkspace, useWorkspaces } from "./data";
import { workspaceThreads } from "./members";
import type { Workspace } from "./types";
import { openWorkspaceWindow } from "./windows";
import { WorkspaceDialog } from "./WorkspaceDialog";
import {
  SIDEBAR_BAND_CLASS_NAME,
  SIDEBAR_BAND_TINT_CLASS_NAME,
} from "../components/sidebar/SidebarSectionLine";
import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";

const DOT_LABEL = {
  waiting: msg({ context: "workspace status, read after its name" })`, waiting`,
  attention: msg({ context: "workspace status, read after its name" })`, needs you`,
  failed: msg({ context: "workspace status, read after its name" })`, failed`,
  unread: msg({ context: "workspace status, read after its name" })`, done`,
  working: msg({ context: "workspace status, read after its name" })`, working`,
} satisfies Record<SidebarStatusDot, unknown>;

const SECTION_ROW_ID = "workspaces";

/** The main window's list of workspaces, between its pinned sessions and its projects. */
export function WorkspaceSection(props: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}) {
  const gt = useGT();
  const workspaces = useWorkspaces();
  const [editing, setEditing] = useState<{ readonly workspace: Workspace | null } | null>(null);
  const empty = workspaces.length === 0;
  const expanded = props.expanded && !empty;
  return (
    <>
      {/* Always in sight in the part of the list that stays: it sticks to whichever edge it passes. */}
      <li
        data-sidebar-list-sticky=""
        className={cn(SIDEBAR_BAND_CLASS_NAME, "sticky top-0 -bottom-px z-20 bg-sidebar")}
      >
        <div className={cn("flex", SIDEBAR_BAND_TINT_CLASS_NAME)}>
          <button
            type="button"
            data-sidebar-row={SECTION_ROW_ID}
            aria-expanded={empty ? undefined : expanded}
            disabled={empty}
            onClick={() => props.onExpandedChange(!expanded)}
            className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-1.5 pe-7 text-start text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none"
          >
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
                !expanded && "-rotate-90",
                empty && "invisible",
              )}
            />
            <span className="min-w-0 truncate font-semibold text-sidebar-foreground">
              <T>Workspaces</T>
            </span>
            {empty ? null : (
              <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
                {workspaces.length}
              </span>
            )}
            {expanded || empty ? null : <WorkspacesDot />}
          </button>
          <span className="absolute inset-y-0 end-1 flex items-center">
            <SharedTooltipTrigger
              label={gt`New workspace`}
              render={
                <Button
                  data-sidebar-action-for={SECTION_ROW_ID}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`New workspace`}
                  onClick={() => setEditing({ workspace: null })}
                />
              }
            >
              <PlusIcon aria-hidden />
            </SharedTooltipTrigger>
          </span>
        </div>
        {editing === null ? null : (
          <WorkspaceDialog
            workspace={editing.workspace}
            onClose={() => setEditing(null)}
            onCreated={(id) => {
              props.onExpandedChange(true);
              openWorkspaceWindow(id);
            }}
          />
        )}
      </li>
      {expanded ? (
        <li className="-mb-px list-none">
          <ul>
            {workspaces.map((workspace) => (
              <WorkspaceRow
                key={workspace.id}
                workspace={workspace}
                onEdit={() => setEditing({ workspace })}
              />
            ))}
          </ul>
        </li>
      ) : null}
    </>
  );
}

/** The most urgent state among all workspaces, for their closed section. */
function WorkspacesDot() {
  const m = useMessages();
  const workspaces = useWorkspaces();
  const threads = useQuietThreadShells(false);
  const projects = useProjects();
  const lastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dot = mostUrgentSidebarDot(
    workspaces.map((workspace) => workspaceDot(workspace, threads, projects, lastVisitedAtById)),
  );
  if (dot === null) return null;
  return (
    <>
      <SidebarDot dot={dot} />
      <span className="sr-only">{m(DOT_LABEL[dot])}</span>
    </>
  );
}

/** Whether a thread is one of the open rows, which a folder's own dot also stands for. */
const isOpenRow = (thread: EnvironmentThreadShell, now: string) =>
  thread.archivedAt === null &&
  thread.settledOverride !== "settled" &&
  isListedThreadLineage(thread.lineage) &&
  !effectiveSnoozed(thread, { now });

function workspaceDot(
  workspace: Workspace,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
  lastVisitedAtById: Readonly<Record<string, string>>,
): SidebarStatusDot | null {
  const now = new Date().toISOString();
  return mostUrgentSidebarDot(
    workspaceThreads(workspace, threads, projects)
      .shown.filter((thread) => isOpenRow(thread, now))
      .map((thread) =>
        resolveSidebarStatusDot(
          resolveThreadListRowStatus(thread),
          hasUnseenCompletion({
            ...thread,
            lastVisitedAt: resolveThreadLastVisitedAt(
              thread.lastVisitedAt,
              lastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
            ),
          }),
        ),
      ),
  );
}

function useWorkspaceMenu(workspace: Workspace, onEdit: () => void) {
  const gt = useGT();
  const m = useMessages();
  return async (event: MouseEvent, at: { x: number; y: number }, offersOpen: boolean) => {
    const clicked = await readLocalApi()?.contextMenu.show(
      [
        ...(offersOpen
          ? [{ id: "open" as const, label: gt({ context: "verb, open the workspace" })`Open` }]
          : []),
        { id: "edit", label: gt`Edit` },
        { id: "delete", label: gt`Delete workspace`, separatorBefore: true, destructive: true },
      ],
      at,
      contextMenuSourceOf(event),
    );
    if (clicked === "open") openWorkspaceWindow(workspace.id);
    else if (clicked === "edit") onEdit();
    else if (clicked === "delete") deleteWithUndo(workspace, m);
  };
}

/** Which workspace a window belongs to, above its list. */
export function WorkspaceHeading({
  workspace,
  onEdit,
}: {
  readonly workspace: Workspace;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  const showMenu = useWorkspaceMenu(workspace, onEdit);
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  return (
    <div
      data-workspace-heading=""
      className="flex h-7.25 shrink-0 items-center gap-2 border-b border-sidebar-border bg-foreground/9 ps-2 pe-1 text-sm text-sidebar-foreground forced-colors:border"
      onContextMenu={(event) => {
        event.preventDefault();
        void showMenu(event, { x: event.clientX, y: event.clientY }, false);
      }}
    >
      <LayoutGridIcon aria-hidden className="size-4 shrink-0" />
      <SharedTooltipTrigger
        label={workspace.name}
        disabled={cutOffName !== workspace.name}
        align="start"
        render={
          <h2
            ref={(name) => {
              if (name === null) return;
              return observeResize(name, () =>
                setCutOffName(name.scrollWidth > name.clientWidth ? workspace.name : null),
              );
            }}
            className="min-w-0 flex-1 truncate font-semibold"
            dir="auto"
          />
        }
      >
        {workspace.name}
      </SharedTooltipTrigger>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-haspopup="menu"
        aria-label={gt`Workspace actions`}
        onClick={(event) => {
          const { left, bottom } = event.currentTarget.getBoundingClientRect();
          void showMenu(event, { x: left, y: bottom }, false);
        }}
      >
        <EllipsisIcon aria-hidden />
      </Button>
    </div>
  );
}

function WorkspaceRow({
  workspace,
  onEdit,
}: {
  readonly workspace: Workspace;
  readonly onEdit: () => void;
}) {
  const m = useMessages();
  const dot = workspaceDot(
    workspace,
    useQuietThreadShells(false),
    useProjects(),
    useUiStateStore((state) => state.threadLastVisitedAtById),
  );
  const showMenu = useWorkspaceMenu(workspace, onEdit);
  return (
    <li className="border-b border-sidebar-border">
      <button
        type="button"
        data-workspace={workspace.id}
        data-sidebar-parent={SECTION_ROW_ID}
        data-sidebar-row={`workspace:${workspace.id}`}
        className="flex w-full cursor-pointer items-center gap-2 py-1.25 ps-2 pe-2.5 text-start text-sm leading-4.5 font-medium text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => openWorkspaceWindow(workspace.id)}
        onContextMenu={(event) => {
          event.preventDefault();
          void showMenu(event, { x: event.clientX, y: event.clientY }, true);
        }}
      >
        <SidebarDottedIcon dot={dot}>
          <LayoutGridIcon aria-hidden className="size-4" />
        </SidebarDottedIcon>
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {workspace.name}
        </span>
        {dot === null ? null : <span className="sr-only">{m(DOT_LABEL[dot])}</span>}
      </button>
    </li>
  );
}

function deleteWithUndo(workspace: Workspace, m: M): void {
  const { undo } = deleteWorkspace(workspace.id);
  const toastId = toastManager.add({
    type: "success",
    title: m(msg`Deleted ${{ name: workspace.name }}`),
    description: m(msg("Its sessions and projects are still here.")),
    timeout: 10_000,
    actionProps: {
      children: m(msg({ context: "button, takes back the deletion" })`Undo`),
      onClick: () => {
        undo();
        toastManager.close(toastId);
      },
    },
    data: { hideCopyButton: true },
  });
}
