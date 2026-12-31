import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { ChevronDownIcon, CopyMinusIcon, PinIcon, PlusIcon } from "lucide-react";
import { msg, T, useGT, useMessages, Var, part, plural } from "gt-react";
import { memo, useState } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { projectIconColorClassName } from "../../projectIconColors";
import { projectAccentColor } from "../../projectIdentity";
import { useProjectRowColors } from "../../state/projectColors";
import { useWorkspaceWindow } from "../../workspaces/windows";
import { keepUnderPointer } from "./keepUnderPointer";
import { closeSessions, useSomeSessionOpen } from "./openSessions";
import {
  mostUrgentSidebarDot,
  resolveSidebarStatusDot,
  SidebarDot,
  type SidebarStatusDot,
} from "./SidebarStatusDot";
import {
  SIDEBAR_HOLDS_OPEN_CLASS_NAME,
  sidebarHeadingClassName,
  sidebarProjectGroundClassName,
} from "./SidebarSectionLine";

const PROJECT_DRAG_TYPE = "application/x-t3-project-folder";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  waiting: msg({ context: "project folder status, read after its name" })`, waiting`,
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  failed: msg({ context: "project folder status, read after its name" })`, failed`,
  unread: msg({ context: "project folder status, read after its name" })`, done`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

const NO_SESSION_KEYS: readonly string[] = [];

type HintStatus =
  | "approval"
  | "attention"
  | "limited"
  | "failed"
  | "working"
  | "unread"
  | "waiting";

const HINT_ORDER: readonly HintStatus[] = [
  "approval",
  "attention",
  "limited",
  "failed",
  "working",
  "unread",
  "waiting",
];

function sessionHint(status: HintStatus, count: number) {
  switch (status) {
    case "approval":
      return msg`${plural({ count }, { one: part`${{ count }} session needs approval`, other: part`${{ count }} sessions need approval` })}`;
    case "attention":
      return msg`${plural({ count }, { one: part`${{ count }} session needs you`, other: part`${{ count }} sessions need you` })}`;
    case "limited":
      return msg`${plural({ count }, { one: part`${{ count }} session at a usage limit`, other: part`${{ count }} sessions at a usage limit` })}`;
    case "failed":
      return msg`${plural({ count }, { one: part`${{ count }} session failed`, other: part`${{ count }} sessions failed` })}`;
    case "working":
      return msg`${plural({ count }, { one: part`${{ count }} session working`, other: part`${{ count }} sessions working` })}`;
    case "unread":
      return msg`${plural({ count }, { one: part`${{ count }} session done, not opened yet`, other: part`${{ count }} sessions done, not opened yet` })}`;
    case "waiting":
      return msg`${plural({ count }, { one: part`${{ count }} session waiting`, other: part`${{ count }} sessions waiting` })}`;
  }
}

function folderSection(group: SidebarProjectSnapshot) {
  return group.archived ? "archived" : group.pinned ? "pinned" : "open";
}

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/**
 * A project folder in the boring sidebar. It reads like a shelf header: a trailing
 * count and chevron, with the count only while closed and a status dot whenever hidden
 * threads need you.
 */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  /** The rows on screen, for a heading whose dot stands for every thread in the folder. */
  shownThreads?: readonly EnvironmentThreadShell[] | undefined;
  /** A thread in a section under one of these sessions waits for the user. */
  sectionDot?: SidebarStatusDot | null | undefined;
  onDragProject: ((key: string | null) => void) | undefined;
  draggedProject: SidebarProjectSnapshot | undefined;
  onDropProject: (group: SidebarProjectSnapshot) => void;
  sessionCount?: number | undefined;
  /** Whether rows stand below it. */
  hasRows?: boolean | undefined;
  /** Closed, with the open session inside. Only the VS Code-like layout says so. */
  holdsOpen: boolean;
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
    /** Null while none of its sessions is open. */
    collapseSessions: (() => void) | null,
  ) => void;
  /** Its listed sessions that have something to open, and the ones in their sections. */
  sessionKeys?: readonly string[] | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { group, collapsed, hiddenThreads } = props;
  const [dragOver, setDragOver] = useState(false);
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  const canDrop =
    props.onDragProject &&
    props.draggedProject &&
    props.draggedProject !== group &&
    folderSection(props.draggedProject) === folderSection(group);
  if (dragOver && !canDrop) setDragOver(false);
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dottedThreads = [...(props.shownThreads ?? []), ...hiddenThreads].map((thread) => ({
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
    ),
  }));
  const sessions = props.sessionCount !== undefined;
  const workspaceWindow = useWorkspaceWindow();
  const sessionKeys = props.sessionKeys ?? NO_SESSION_KEYS;
  const canCollapse = useSomeSessionOpen(sessionKeys) && !collapsed;
  const collapseSessions = () => closeSessions(workspaceWindow, sessionKeys);
  const dot = sessions ? null : resolveSidebarFolderDot(dottedThreads);
  const sessionStates = sessions
    ? dottedThreads.map((thread) => {
        const status = resolveThreadListRowStatus(thread);
        return { status, dot: resolveSidebarStatusDot(thread, hasUnseenCompletion(thread)) };
      })
    : [];
  const rowDot = mostUrgentSidebarDot([
    ...sessionStates.map((state) => state.dot),
    sessions ? (props.sectionDot ?? null) : null,
  ]);
  const hintStatuses = sessionStates.map(({ status, dot }) =>
    status === "approval" || status === "limited" ? status : dot,
  );
  const hints = HINT_ORDER.flatMap((status) => {
    const matching = hintStatuses.filter((candidate) => candidate === status).length;
    return matching === 0 ? [] : [m(sessionHint(status, matching))];
  });
  if (sessions && props.sectionDot) hints.push(gt`A thread in its sections needs you`);
  const nameHint = cutOffName === group.displayName ? group.displayName : null;
  const count = props.sessionCount ?? (collapsed ? hiddenThreads.length : 0);
  const hasCount = count > 0;
  const rowColors = useProjectRowColors();
  const iconFallbacks = groupIconFallbacks(group.memberProjects, group);
  const accentColor =
    rowColors && !group.isScratch
      ? projectAccentColor([group, ...iconFallbacks], rowColors)
      : undefined;
  return (
    <li
      data-testid="sidebar-project-folder"
      className={cn(
        "group/project-folder",
        sessions
          ? cn(
              sidebarHeadingClassName("project", props.hasRows === true),
              props.holdsOpen && "sidebar-row-open-light-ink",
            )
          : "relative mt-2 list-none first:mt-0",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-0",
          sessions
            ? cn(
                sidebarProjectGroundClassName(accentColor),
                props.holdsOpen && SIDEBAR_HOLDS_OPEN_CLASS_NAME,
              )
            : cn(
                "rounded-(--control-radius)",
                group.isScratch
                  ? "border border-dashed border-sidebar-muted-foreground/50"
                  : accentColor &&
                      cn("bg-current opacity-15", projectIconColorClassName(accentColor)),
              ),
        )}
      />
      <SharedTooltipTrigger
        side="right"
        align="start"
        disabled={hints.length === 0 && nameHint === null}
        label={
          <div className="flex flex-col gap-0.5">
            {nameHint ? <span className="font-medium">{nameHint}</span> : null}
            {hints.map((hint) => (
              <span key={hint}>{hint}</span>
            ))}
          </div>
        }
        render={
          <button
            type="button"
            data-sidebar-row={rowId}
            data-project-folder={group.projectKey}
            aria-expanded={!collapsed}
            aria-current={props.holdsOpen ? "true" : undefined}
            draggable={!!props.onDragProject}
            onDragStart={(event) => {
              event.dataTransfer.setData(PROJECT_DRAG_TYPE, "");
              event.dataTransfer.effectAllowed = "move";
              props.onDragProject?.(group.projectKey);
            }}
            onDragEnd={() => props.onDragProject?.(null)}
            onDragOver={(event) => {
              if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDragOver(true);
            }}
            onDragLeave={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              )
                return;
              setDragOver(false);
            }}
            onDrop={(event) => {
              if (!canDrop || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return;
              event.preventDefault();
              setDragOver(false);
              props.onDropProject(group);
            }}
            data-thread-move-over={dragOver ? "" : undefined}
            onClick={() => props.onToggle(group)}
            onContextMenu={(event) => {
              event.preventDefault();
              props.onContextMenu(
                group,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
                canCollapse ? collapseSessions : null,
              );
            }}
            className={cn(
              "relative flex w-full cursor-pointer [&[draggable=true]]:cursor-grab items-center gap-2.5 px-(--sidebar-row-content-inset) text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70",
              !props.holdsOpen && "hover:bg-sidebar-row-hover",
              sessions
                ? cn("h-7 gap-1.5 ps-1.5", rowDot ? "pe-11" : "pe-7")
                : "h-8 rounded-(--control-radius)",
              canCollapse &&
                (rowDot
                  ? "pointer-fine:group-hover/project-folder:pe-17 pointer-fine:group-has-focus-visible/project-folder:pe-17"
                  : "pointer-fine:group-hover/project-folder:pe-13 pointer-fine:group-has-focus-visible/project-folder:pe-13"),
            )}
          />
        }
      >
        {props.sessionCount !== undefined ? (
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        ) : null}
        <ProjectFavicon
          project={group}
          fallbackProjects={iconFallbacks}
          className="pointer-events-none size-4 shrink-0"
        />
        <span
          ref={(name) => {
            if (name === null) return;
            return observeResize(name, () =>
              setCutOffName(name.scrollWidth > name.clientWidth ? group.displayName : null),
            );
          }}
          className={cn(
            "min-w-0 truncate font-semibold text-sidebar-foreground text-sm",
            !sessions && "flex-1",
          )}
          dir={textDirection(group.displayName)}
        >
          {group.displayName}
        </span>
        {rowDot ? <span className="sr-only">{m(FOLDER_DOT_LABEL[rowDot])}</span> : null}
        {sessions ? (
          <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
            {count}
          </span>
        ) : null}
        {group.pinned ? (
          <PinIcon
            aria-label={gt`Pinned`}
            role="img"
            className="size-3 shrink-0 text-sidebar-muted-foreground"
          />
        ) : null}
        {dot ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
            <span className="sr-only">{m(FOLDER_DOT_LABEL[dot])}</span>
          </span>
        ) : null}
        {/* Widens to the new-thread button while it shows; empty, it also gives back its flex gap. */}
        {sessions ? null : (
          <span
            className={cn(
              "flex min-w-0 shrink-0 justify-end group-hover/project-folder:min-w-4 group-has-[[data-sidebar-action-for]:focus]/project-folder:min-w-4 pointer-coarse:min-w-4",
              !hasCount &&
                "-ml-2.5 group-hover/project-folder:ml-0 group-has-[[data-sidebar-action-for]:focus]/project-folder:ml-0 pointer-coarse:ml-0",
            )}
          >
            {hasCount ? (
              <span className="text-xs tabular-nums text-sidebar-muted-foreground group-hover/project-folder:invisible group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible pointer-coarse:invisible">
                {count}
              </span>
            ) : null}
          </span>
        )}
        {props.sessionCount === undefined ? (
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        ) : null}
      </SharedTooltipTrigger>
      {/* In the native list it sits over the count, which hides on hover or focus. */}
      <span
        className={cn(
          "absolute inset-y-0 flex items-center",
          sessions
            ? "end-1"
            : "right-6 opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 pointer-coarse:opacity-100",
        )}
      >
        {/* Touch has it in the menu only. */}
        {canCollapse ? (
          <span className="flex opacity-0 group-hover/project-folder:opacity-100 group-has-focus-visible/project-folder:opacity-100 pointer-coarse:hidden">
            <SharedTooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Collapse sessions of ${{ project: group.displayName }}`}
                  onClick={(event) => {
                    const row = event.currentTarget.closest("li");
                    keepUnderPointer(event, row?.parentElement ?? null, row);
                    // The button goes with the last open session, and the focus with it.
                    row?.querySelector<HTMLElement>("[data-project-folder]")?.focus();
                    collapseSessions();
                  }}
                />
              }
              label={gt`Collapse sessions`}
            >
              <CopyMinusIcon aria-hidden />
            </SharedTooltipTrigger>
          </span>
        ) : null}
        {/* Beside the button that comes and goes, so it never moves. */}
        {rowDot ? (
          <span className="pointer-events-none flex shrink-0 pe-1">
            <SidebarDot dot={rowDot} />
          </span>
        ) : null}
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`New thread in ${{ project: group.displayName }}`}
              onClick={() => props.onNewThread(group)}
            />
          }
          label={
            <>
              <T>
                New thread in <Var>{group.displayName}</Var>
              </T>
            </>
          }
        >
          <PlusIcon aria-hidden />
        </SharedTooltipTrigger>
      </span>
    </li>
  );
});
