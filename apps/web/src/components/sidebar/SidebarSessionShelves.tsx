import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { presentThreadShell, scopeProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  AlarmClockIcon,
  ArchiveIcon,
  ChevronDownIcon,
  CheckIcon,
  EyeOffIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { ARCHIVE_ACTIONS, useArchivedThreadActions } from "../../hooks/useArchivedThreadActions";
import { useClientSettings } from "../../hooks/useSettings";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { cn } from "../../lib/utils";
import {
  buildSidebarProjectSnapshots,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { ProjectFavicon } from "../ProjectFavicon";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ProjectShelf } from "./projectShelves";
import { projectKeysOf } from "./projectShelves.logic";
import {
  bySessionActivity,
  sessionShelfFolders,
  type SessionShelf,
  type useSessionShelfPreferences,
} from "./sessionShelves";
import {
  SIDEBAR_HOLDS_OPEN_CLASS_NAME,
  sidebarHeadingClassName,
  sidebarProjectGroundClassName,
  SidebarProjectStrip,
  sidebarRowClassName,
  SidebarShelfStrip,
} from "./SidebarSectionLine";
import { useProjects } from "../../state/entities";

export type SessionShelfPreferences = ReturnType<typeof useSessionShelfPreferences>;
type Preferences = SessionShelfPreferences;
type Folder = ReturnType<typeof sessionShelfFolders>[number];
type ArchiveScope = {
  environmentIds: readonly EnvironmentId[];
  scopedProjectKeys: ReadonlySet<string> | null;
  /** How many there are, once known without loading them. */
  count: number | null;
  environmentLabels: ReadonlyMap<EnvironmentId, string>;
};
const icons = {
  working: ActivityIcon,
  hidden: EyeOffIcon,
  snoozed: AlarmClockIcon,
  settled: CheckIcon,
  archive: ArchiveIcon,
};

export function SessionShelfBar(props: {
  /** `hidden` is a workspace's own, so it needs a `label`. */
  shelf: SessionShelf | "hidden" | "working";
  label?: string;
  preferences: Preferences;
  count: number | null;
  expanded: boolean;
  /** Closed, with the open session inside. */
  holdsOpen?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const { shelf, preferences, expanded, count } = props;
  const Icon = icons[shelf];
  return (
    <div className="flex min-h-7 flex-col border-t border-sidebar-border last:border-b">
      <button
        type="button"
        data-sidebar-row={`shelf:${shelf}`}
        data-testid={`sidebar-${shelf}-shelf-toggle`}
        aria-expanded={expanded}
        aria-current={props.holdsOpen ? "true" : undefined}
        onClick={props.onToggle}
        onContextMenu={preferences.onContextMenu}
        className={cn(
          "flex h-[calc(1.75rem-1px)] shrink-0 cursor-pointer items-center gap-1.5 px-1.5 text-xs text-sidebar-foreground outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
          props.holdsOpen ? SIDEBAR_HOLDS_OPEN_CLASS_NAME : "hover:bg-sidebar-row-hover",
        )}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-start">
          {props.label ?? (shelf === "hidden" ? null : preferences.labels[shelf])}
        </span>
        {count === null ? null : (
          <span className="text-2xs tabular-nums text-sidebar-muted-foreground">{count}</span>
        )}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-2.5 shrink-0 text-sidebar-muted-foreground",
            !expanded && "-rotate-90",
          )}
        />
      </button>
      {expanded ? (
        <ul
          role="presentation"
          className="flex min-h-0 flex-col gap-px overflow-x-hidden overflow-y-auto overscroll-contain pb-px [overflow-anchor:none]"
        >
          {count === 0 ? (
            <li className="px-5 py-1 text-xs text-sidebar-muted-foreground">
              <T>No threads yet</T>
            </li>
          ) : (
            props.children
          )}
        </ul>
      ) : null}
    </div>
  );
}

function ShelfFolder(props: {
  shelf: SessionShelf;
  folder: Folder;
  preferences: Preferences;
  /** Closed, with the open session inside. */
  holdsOpen?: boolean;
  children: ReactNode;
}) {
  const { rowId, group, collapsed, count } = props.folder;
  return (
    <>
      <li
        className={cn(
          sidebarHeadingClassName("project", !collapsed),
          sidebarProjectGroundClassName(undefined),
          props.holdsOpen && SIDEBAR_HOLDS_OPEN_CLASS_NAME,
        )}
      >
        <button
          type="button"
          data-sidebar-row={rowId}
          data-sidebar-parent={`shelf:${props.shelf}`}
          aria-expanded={!collapsed}
          aria-current={props.holdsOpen ? "true" : undefined}
          onClick={() => props.preferences.toggleFolder(rowId)}
          className={cn(
            "flex h-6 w-full cursor-pointer items-center gap-1.5 px-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
            !props.holdsOpen && "hover:bg-sidebar-row-hover",
          )}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground",
              collapsed && "-rotate-90",
            )}
          />
          <ProjectFavicon project={group} className="size-4 shrink-0" defer />
          <span className="min-w-0 flex-1 truncate text-start font-medium" dir="auto">
            {group.displayName}
          </span>
          <span className="pe-1 text-2xs tabular-nums text-sidebar-muted-foreground">{count}</span>
        </button>
      </li>
      {collapsed ? null : props.children}
    </>
  );
}

const archivePageSize = 30;

type ArchivedActions = ReturnType<typeof useArchivedThreadActions>;

function ArchiveRows(props: {
  rowId: string;
  threads: readonly EnvironmentThreadShell[];
  actions: ArchivedActions;
  /** Under a line at the end of a project. */
  inProject?: { color: ProjectIconColor | undefined };
}) {
  const { rowId, threads, actions, inProject } = props;
  const m = useMessages();
  const [limit, setLimit] = useState(archivePageSize);
  return (
    <>
      {threads.slice(0, limit).map((thread) => {
        const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
        return (
          <li
            key={key}
            onContextMenu={(event) => {
              event.preventDefault();
              void actions.handleContextMenu(
                thread,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
            className={cn(sidebarRowClassName(inProject ? 2 : 1), "group/archive")}
          >
            <SidebarProjectStrip color={inProject?.color} />
            {inProject ? <SidebarShelfStrip /> : null}
            <div className="flex items-center gap-1 ps-4.75 pe-1 hover:bg-sidebar-row-hover focus-within:bg-sidebar-row-hover">
              <button
                type="button"
                data-sidebar-row={key}
                data-sidebar-parent={rowId}
                aria-haspopup="menu"
                disabled={actions.pendingKeys.has(key)}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  void actions.handleContextMenu(
                    thread,
                    { x: rect.left, y: rect.bottom },
                    contextMenuSourceOf(event),
                  );
                }}
                className="flex min-w-0 flex-1 cursor-pointer select-none flex-col py-1 text-start text-xs outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="line-clamp-2 w-full font-medium wrap-anywhere" dir="auto">
                  {thread.title}
                </span>
                <span className="w-full truncate text-2xs text-sidebar-muted-foreground">
                  <RelativeTime timestamp={thread.archivedAt ?? thread.createdAt} />
                </span>
              </button>
              <span className="flex opacity-0 group-hover/archive:opacity-100 group-focus-within/archive:opacity-100 pointer-coarse:opacity-100">
                {ARCHIVE_ACTIONS.map(({ action, label, threadLabel, Icon }) => (
                  <SharedTooltipTrigger
                    key={action}
                    label={m(label)}
                    render={
                      <Button
                        data-sidebar-action-for={key}
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={m(threadLabel({ title: thread.title }))}
                        disabled={actions.pendingKeys.has(key)}
                        onClick={() => void actions.handleThreadAction(action, thread)}
                      />
                    }
                  >
                    <Icon aria-hidden />
                  </SharedTooltipTrigger>
                ))}
              </span>
            </div>
          </li>
        );
      })}
      {threads.length > limit ? (
        <li className={sidebarRowClassName(inProject ? 2 : 1)}>
          <SidebarProjectStrip color={inProject?.color} />
          {inProject ? <SidebarShelfStrip /> : null}
          <button
            type="button"
            className="h-6 w-full cursor-pointer text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover"
            data-sidebar-row={`${rowId}:more`}
            data-sidebar-parent={rowId}
            onClick={() => setLimit((value) => value + archivePageSize)}
          >
            <T>Show more</T>
          </button>
        </li>
      ) : null}
    </>
  );
}

function ArchiveFolder(props: {
  folder: Folder;
  preferences: Preferences;
  actions: ArchivedActions;
}) {
  const { folder } = props;
  return (
    <ShelfFolder preferences={props.preferences} folder={folder} shelf="archive">
      <ArchiveRows rowId={folder.rowId} threads={folder.threads} actions={props.actions} />
    </ShelfFolder>
  );
}

function ArchiveStatus(props: { error: boolean; isLoading: boolean; onRetry: () => void }) {
  const gt = useGT();
  if (props.error)
    return (
      <Button size="sm" variant="ghost-muted" onClick={props.onRetry}>
        {gt`Could not load archived threads`} · {gt`Retry`}
      </Button>
    );
  return props.isLoading ? (
    <p className="px-5 py-1 text-xs text-sidebar-muted-foreground">{gt`Loading archived threads`}</p>
  ) : null;
}

/** The archived sessions of one project. */
function ProjectArchive(props: {
  rowId: string;
  group: SidebarProjectSnapshot;
  color: ProjectIconColor | undefined;
}) {
  const { group, color } = props;
  const { snapshots, isLoading, error, refresh } = useArchivedThreadSnapshots([
    ...new Set(group.memberProjectRefs.map((ref) => ref.environmentId)),
  ]);
  const actions = useArchivedThreadActions(refresh);
  const members = new Set(projectKeysOf(group));
  const threads = bySessionActivity(
    snapshots.flatMap(({ environmentId, snapshot }) =>
      snapshot.threads
        .filter((thread) => members.has(`${environmentId}:${thread.projectId}`))
        .map((thread) => presentThreadShell(environmentId, thread)),
    ),
  );
  return (
    <>
      <ArchiveRows rowId={props.rowId} threads={threads} actions={actions} inProject={{ color }} />
      {error !== null || (isLoading && threads.length === 0) ? (
        <li className={sidebarRowClassName(2)}>
          <SidebarProjectStrip color={color} />
          <SidebarShelfStrip />
          <ArchiveStatus error={error !== null} isLoading={isLoading} onRetry={refresh} />
        </li>
      ) : null}
    </>
  );
}

/** Snoozed, Settled or Archive at the end of a project, and what it lists while it is open. */
export function SidebarProjectShelf(props: {
  line: ProjectShelf;
  group: SidebarProjectSnapshot;
  color: ProjectIconColor | undefined;
  parentRow: string;
  /** Closed, with the open session inside. */
  holdsOpen: boolean;
  preferences: Preferences;
  onToggle: (line: ProjectShelf) => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const { line, group, color, preferences } = props;
  const Icon = icons[line.shelf];
  return (
    <>
      <li className={cn("list-none", sidebarRowClassName(1))}>
        <SidebarProjectStrip color={color} />
        <button
          type="button"
          data-sidebar-row={line.rowId}
          data-sidebar-parent={props.parentRow}
          aria-expanded={line.expanded}
          aria-current={props.holdsOpen ? "true" : undefined}
          onClick={() => props.onToggle(line)}
          onContextMenu={preferences.onContextMenu}
          className={cn(
            "flex h-7.5 w-full cursor-pointer items-center gap-1.5 ps-1.5 pe-2.5 pb-0.5 text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            props.holdsOpen ? SIDEBAR_HOLDS_OPEN_CLASS_NAME : "hover:bg-sidebar-row-hover",
          )}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground",
              !line.expanded && "-rotate-90",
            )}
          />
          <Icon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          <span className="min-w-0 truncate">{preferences.labels[line.shelf]}</span>
          <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
            {line.count}
          </span>
        </button>
      </li>
      {!line.expanded ? null : line.shelf === "archive" ? (
        <ProjectArchive rowId={line.rowId} group={group} color={color} />
      ) : (
        props.children
      )}
      {line.more ? (
        <li className={cn("list-none", sidebarRowClassName(2))}>
          <SidebarProjectStrip color={color} />
          <SidebarShelfStrip />
          <button
            type="button"
            data-sidebar-row={`${line.rowId}:more`}
            data-sidebar-parent={line.rowId}
            aria-disabled={line.more.loading}
            onClick={line.more.show}
            className="h-6 w-full cursor-pointer text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {line.more.loading
              ? gt`Loading`
              : line.more.failed
                ? gt`Could not load older threads. Retry`
                : gt`${plural(
                    { count: line.more.count },
                    {
                      one: part`Show ${{ count: line.more.count }} more`,
                      other: part`Show ${{ count: line.more.count }} more`,
                    },
                  )}`}
          </button>
        </li>
      ) : null}
    </>
  );
}

function useArchiveFolders(
  { environmentIds, scopedProjectKeys, environmentLabels }: ArchiveScope,
  expanded: boolean | null,
  collapsed: Preferences["collapsed"],
) {
  const resolve = useMessages();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const listedProjects = useProjects();
  // A count needs the entire archive. Subscribe on first open and keep the count up to date after that.
  const { snapshots, isLoading, error, refresh } = useArchivedThreadSnapshots(
    expanded === null ? [] : environmentIds,
  );
  const pages = snapshots.map(({ environmentId, snapshot }) => ({
    environmentId,
    threads:
      scopedProjectKeys === null
        ? snapshot.threads
        : snapshot.threads.filter((thread) =>
            scopedProjectKeys?.has(`${environmentId}:${thread.projectId}`),
          ),
  }));
  const count = pages.reduce((total, page) => total + page.threads.length, 0);
  const folders = expanded
    ? sessionShelfFolders(
        "archive",
        buildSidebarProjectSnapshots(
          {
            projects: snapshots.flatMap(({ environmentId, snapshot }) =>
              snapshot.projects.map((project) => scopeProject(environmentId, project)),
            ),
            knownProjects: listedProjects,
            settings,
            primaryEnvironmentId,
            groupScratchProjects: true,
            resolveEnvironmentLabel: (id) => environmentLabels.get(id) ?? null,
          },
          resolve,
        ),
        pages.flatMap(({ environmentId, threads }) =>
          threads.map((thread) => presentThreadShell(environmentId, thread)),
        ),
        collapsed,
      )
    : [];
  return { folders, count, isLoading, error, refresh };
}

function ArchiveShelf({ preferences, scope }: { preferences: Preferences; scope: ArchiveScope }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const { folders, count, isLoading, error, refresh } = useArchiveFolders(
    scope,
    expanded,
    preferences.collapsed,
  );
  const actions = useArchivedThreadActions(refresh);
  return (
    <SessionShelfBar
      shelf="archive"
      expanded={!!expanded}
      preferences={preferences}
      count={expanded === null || isLoading || error ? scope.count : count}
      onToggle={() => setExpanded((open) => !open)}
    >
      {folders.map((folder) => (
        <ArchiveFolder
          key={folder.rowId}
          folder={folder}
          preferences={preferences}
          actions={actions}
        />
      ))}
      {error || isLoading ? (
        <li>
          <ArchiveStatus error={!!error} isLoading={isLoading} onRetry={refresh} />
        </li>
      ) : null}
    </SessionShelfBar>
  );
}

type ParkedShelf = {
  folders: readonly Folder[];
  expanded: boolean;
  count: number;
  onToggle: () => void;
};

export function SidebarSessionShelves(props: {
  slot: HTMLElement | null;
  preferences: Preferences;
  working: {
    count: number;
    expanded: boolean;
    onToggle: () => void;
    rows: readonly ReactNode[];
  } | null;
  snoozed: ParkedShelf;
  settled: ParkedShelf;
  archive: ArchiveScope;
  renderFolder: (folder: Folder, section: "settled" | "snoozed") => ReactNode;
  moreSettled: ReactNode;
  /** The folded row around the open session, by its `data-sidebar-row`. */
  foldedOpenRow: string | null;
  /** Lists only what no project of the list holds, so an empty shelf has no bar. */
  onlyFilled: boolean;
  /** A shelf above the others, in a workspace. */
  first?: ReactNode;
}) {
  const { preferences, working } = props;
  if (!props.slot) return null;
  return createPortal(
    <>
      {working ? (
        <SessionShelfBar
          shelf="working"
          preferences={preferences}
          count={working.count}
          expanded={working.expanded}
          holdsOpen={props.foldedOpenRow === "shelf:working"}
          onToggle={working.onToggle}
        >
          {working.rows}
        </SessionShelfBar>
      ) : null}
      {props.first}
      {(["snoozed", "settled"] as const).map((shelf) => {
        if (preferences.hidden.includes(shelf)) return null;
        const section = props[shelf];
        if (props.onlyFilled && section.count === 0) return null;
        return (
          <SessionShelfBar
            key={shelf}
            shelf={shelf}
            preferences={preferences}
            count={section.count}
            expanded={section.expanded}
            holdsOpen={props.foldedOpenRow === `shelf:${shelf}`}
            onToggle={section.onToggle}
          >
            {section.folders.map((folder) => (
              <ShelfFolder
                key={folder.rowId}
                preferences={preferences}
                folder={folder}
                holdsOpen={props.foldedOpenRow === folder.rowId}
                shelf={shelf}
              >
                {props.renderFolder(folder, shelf)}
              </ShelfFolder>
            ))}
            {shelf === "settled" ? props.moreSettled : null}
          </SessionShelfBar>
        );
      })}
      {preferences.hidden.includes("archive") ||
      (props.onlyFilled && !props.archive.count) ? null : (
        <ArchiveShelf scope={props.archive} preferences={preferences} />
      )}
    </>,
    props.slot,
  );
}
