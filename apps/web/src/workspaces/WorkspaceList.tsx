import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import { type M, msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, EllipsisIcon, LayoutGridIcon, PlusIcon } from "lucide-react";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";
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
import {
  GoneNotesChoice,
  type GoneNotesHandle,
  useNotesInUse,
} from "../settingsWindow/beads/GoneNotesChoice";
import { notesOfPlace } from "../settingsWindow/beads/notesOwners";
import { settingsWindowLink } from "../settingsWindow/link";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { deleteWorkspace, useWorkspaces } from "./data";
import { isOpenRow, workspaceThreads } from "./members";
import type { Workspace } from "./types";
import { openWorkspaceWindow } from "./windows";
import { WorkspaceDialog } from "./WorkspaceDialog";
import {
  sidebarHeadingClassName,
  sidebarRowClassName,
  SidebarSectionStrip,
} from "../components/sidebar/SidebarSectionLine";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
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
        className={cn(sidebarHeadingClassName("section", expanded), "sticky top-0 -bottom-px z-20")}
      >
        <div className="flex">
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
            {expanded || empty ? null : <WorkspacesDot />}
            <span className="min-w-0 truncate font-semibold text-sidebar-foreground">
              <T>Workspaces</T>
            </span>
            {empty ? null : (
              <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
                {workspaces.length}
              </span>
            )}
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
          <ul className="flex flex-col gap-px pb-px">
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
          thread,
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
  const navigate = useNavigate();
  const owner = { kind: "workspace", id: workspace.id, name: workspace.name } as const;
  const notes = useNotesInUse(owner);
  const [isDeleting, setDeleting] = useState(false);
  const showMenu = async (event: MouseEvent, at: { x: number; y: number }, offersOpen: boolean) => {
    const clicked = await readLocalApi()?.contextMenu.show(
      [
        ...(offersOpen
          ? [{ id: "open" as const, label: gt({ context: "verb, open the workspace" })`Open` }]
          : []),
        { id: "edit", label: gt`Edit` },
        {
          id: "notes",
          label: gt`Notes of this workspace`,
          children: [
            { id: "notes:projects", label: gt`Their projects' notes`, checked: notes === null },
            { id: "notes:own", label: gt`Notes of its own`, checked: notes !== null },
          ],
        },
        { id: "delete", label: gt`Delete workspace…`, separatorBefore: true, destructive: true },
      ],
      at,
      contextMenuSourceOf(event),
    );
    if (clicked === "open") openWorkspaceWindow(workspace.id);
    else if (clicked === "edit") onEdit();
    else if (clicked === "notes:own" || (clicked === "notes:projects" && notes !== null)) {
      void navigate(settingsWindowLink(notesOfPlace(owner)));
    } else if (clicked === "delete") {
      if (notes !== null) return setDeleting(true);
      const confirmed = await readLocalApi()?.dialogs.confirm(
        [
          m(msg`Delete workspace "${{ name: workspace.name }}"?`),
          m(msg("Its sessions and projects stay.")),
        ].join("\n"),
        { variant: "destructive" },
      );
      if (confirmed) deleteWithUndo(workspace, m);
    }
  };
  const dialog: ReactNode =
    isDeleting && notes !== null ? (
      <DeleteWorkspaceDialog
        workspace={workspace}
        notes={notes}
        onClose={() => setDeleting(false)}
      />
    ) : null;
  return { showMenu, dialog };
}

/** Asks what becomes of the workspace's own notes too. */
function DeleteWorkspaceDialog({
  workspace,
  notes,
  onClose,
}: {
  readonly workspace: Workspace;
  readonly notes: BookRecord;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const choice = useRef<GoneNotesHandle>(null);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Delete workspace "${{ name: workspace.name }}"?`}</DialogTitle>
          <DialogDescription>
            <T>Its sessions and projects stay, and use their projects' notes again.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <GoneNotesChoice book={notes} ref={choice} />
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              const { settle } = choice.current ?? {};
              deleteWithUndo(workspace, m, settle);
              onClose();
            }}
          >
            <T>Delete workspace</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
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
  const { showMenu, dialog } = useWorkspaceMenu(workspace, onEdit);
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  return (
    <div
      data-workspace-heading=""
      className="flex h-7.25 shrink-0 items-center gap-2 border-b border-sidebar-section-line bg-sidebar-section sidebar-divider-ink ps-2 pe-1 text-sm text-sidebar-foreground forced-colors:border"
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
      {dialog}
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
  const { showMenu, dialog } = useWorkspaceMenu(workspace, onEdit);
  return (
    <li className={sidebarRowClassName(1)}>
      <SidebarSectionStrip />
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
      {dialog}
    </li>
  );
}

/** `settleNotes` runs once it can no longer be taken back. Until then its notes wait in Settings. */
function deleteWithUndo(workspace: Workspace, m: M, settleNotes?: () => void): void {
  const { undo } = deleteWorkspace(workspace.id);
  let isUndone = false;
  const toastId = toastManager.add({
    type: "success",
    title: m(msg`Deleted ${{ name: workspace.name }}`),
    description: m(msg("Its sessions and projects are still here.")),
    timeout: 10_000,
    actionProps: {
      children: m(msg({ context: "button, takes back the deletion" })`Undo`),
      onClick: () => {
        isUndone = true;
        undo();
        toastManager.close(toastId);
      },
    },
    onClose: () => {
      if (!isUndone) settleNotes?.();
    },
    data: { hideCopyButton: true },
  });
}
