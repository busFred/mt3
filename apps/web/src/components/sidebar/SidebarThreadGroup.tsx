import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  threadGroupPinnable,
  threadGroupPullRequestCount,
  threadGroups,
  type ThreadGroupDestination,
} from "@t3tools/client-runtime/state/thread-groups";
import {
  canSnooze,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useSortable } from "@dnd-kit/sortable";
import { useNavigate } from "@tanstack/react-router";
import { CSS } from "@dnd-kit/utilities";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useState } from "react";
import { observeResize } from "~/lib/observeResize";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import { T, useGT, useMessages } from "gt-react";
import {
  AlarmClockOffIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ClockIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  EllipsisIcon,
  LayersIcon,
  NotebookPenIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  Undo2Icon,
  UngroupIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { useUiStateStore } from "../../uiStateStore";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { useNotesInUse } from "../../settingsWindow/beads/GoneNotesChoice";
import { notesOfPlace } from "../../settingsWindow/beads/notesOwners";
import { settingsWindowLink } from "../../settingsWindow/link";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { GroupStatusMenuItem } from "../statusPage/GroupStatusMenuItem";
import { projectIconTintClassName } from "../../projectIconColors";
import {
  animateSidebarLayoutChanges,
  resolveThreadLastVisitedAt,
  type SidebarSection,
} from "../Sidebar.logic";
import {
  SIDEBAR_GROUP_DRAG_OFFSET,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
  SIDEBAR_SORTABLE_DRAG_ENABLED,
  SnoozeWakeLabel,
  TopStatusIcon,
  resolveThreadStatusPresentation,
} from "./SidebarThreadRow";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
  MenuItemDetail,
} from "../ui/menu";
import { SidebarGroupRow, type GroupRowDetails } from "./SidebarGroupRow";
import {
  SidebarGroupGround,
  SidebarProjectStrip,
  SidebarSectionStrip,
  SidebarShelfStrip,
  sidebarRowClassName,
} from "./SidebarSectionLine";

/** Where the group's agents write. Mounted only while the menu is open. */
function GroupNotesMenu({ group }: { readonly group: ThreadGroup }) {
  const navigate = useNavigate();
  const owner = { kind: "group", id: group.id, name: group.name } as const;
  const hasOwn = useNotesInUse(owner) !== null;
  const open = () => void navigate(settingsWindowLink(notesOfPlace(owner)));
  return (
    <MenuSub>
      <MenuSubTrigger>
        <NotebookPenIcon />
        <T>Notes of this group</T>
      </MenuSubTrigger>
      <MenuSubPopup>
        <MenuRadioGroup value={hasOwn ? "own" : "projects"}>
          {/* Leaving notes of its own is a decision of its own, on their page. */}
          <MenuRadioItem variant="tick" value="projects" onClick={hasOwn ? open : undefined}>
            <T>Their projects' notes</T>
          </MenuRadioItem>
          <MenuRadioItem variant="tick" value="own" onClick={open}>
            <T>Notes of its own</T>
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

type Thread = EnvironmentThreadShell;
interface Outline {
  readonly id: string;
  readonly group: ThreadGroup;
  readonly listGroupId: string;
  readonly members: readonly Thread[];
  /** The Settled page lists only some of the group's loaded settled threads. */
  readonly partial: boolean;
  readonly section: SidebarSection;
  readonly folderRow?: string | undefined;
  readonly active: boolean;
  readonly collapsed: boolean;
  readonly sharedWakeAt: string | null;
}

// Lower is more urgent. A status left out, like offline, leaves the heading its count.
const HEADING_STATUS_RANK: Partial<Record<ThreadListStatus, number>> = {
  input: 0,
  approval: 1,
  request: 2,
  limited: 2,
  failed: 3,
  preparing: 4,
  working: 4,
  waiting: 5,
};
const UNREAD_DONE_RANK = 6;

/** The status of the member whose row status is most urgent, or null when none has one. */
function resolveHeadingStatus(
  members: readonly Thread[],
  localLastVisitedAtById: Readonly<Record<string, string>>,
) {
  let best: { status: ThreadListStatus; unread: boolean; goal: boolean; rank: number } | null =
    null;
  for (const thread of members) {
    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
    );
    const row = { ...thread, lastVisitedAt };
    const status = resolveThreadListRowStatus(row);
    const unread = status === "ready" && hasUnseenCompletion(row);
    const rank =
      status === "ready" ? (unread ? UNREAD_DONE_RANK : undefined) : HEADING_STATUS_RANK[status];
    if (rank !== undefined && (best === null || rank < best.rank)) {
      best = { status, unread, goal: thread.goal?.status === "active", rank };
    }
  }
  return best;
}

/** The group of a heading's row id. Undefined for a thread row. */
export const outlineGroupId = (rowId: string) => /^group:[a-z]+:(.+)$/.exec(rowId)?.[1];
/** The section a heading's row id lists in. */
export const outlineSection = (rowId: string) => /^group:([a-z]+):/.exec(rowId)?.[1];

// Snoozed and Settled hold threads set aside, so their groups start collapsed.
const startsCollapsed = (section: SidebarSection) => section === "snoozed" || section === "settled";

// A saved key is a group toggled away from how its section starts. Pinned and Active cannot
// list the same group together, so sharing the bare group id preserves the state across
// pin/unpin and keeps existing saved entries working. Parked shelves keep section-scoped keys
// so toggling there never collapses or expands the same group above the viewport.
function collapseKey(section: SidebarSection, groupId: string) {
  return startsCollapsed(section) ? `${section}:${groupId}` : groupId;
}

// One outline for each group in each section. `toggled` holds collapse keys.
function sidebarOutlines(
  sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[], string?]>,
  toggled: ReadonlySet<string>,
  activeKey: string | null,
  settledThreads: readonly Thread[],
  loadedThreads: readonly Thread[],
) {
  const result = new Map<string, Outline>();
  const settledGroups = threadGroups(settledThreads);
  // A group's icon lives on its members; the first that has one shows in every section.
  const groupIcons = new Map<string, NonNullable<ThreadGroup["icon"]>>();
  for (const thread of loadedThreads) {
    if (thread.group?.icon && !groupIcons.has(thread.group.id))
      groupIcons.set(thread.group.id, thread.group.icon);
  }
  for (const [section, threads, folderRow] of sections) {
    for (const [groupId, members] of threadGroups(threads)) {
      const keys = members.map((t) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id)));
      const listGroupId = folderRow ? `${groupId}#${folderRow}` : groupId;
      const id = `group:${section}:${listGroupId}`;
      const group = members[0]!.group!;
      const icon = groupIcons.get(groupId);
      const outline = {
        id,
        group: icon ? { ...group, icon } : group,
        listGroupId,
        section,
        folderRow,
        members,
        partial:
          section === "settled" && (settledGroups.get(groupId)?.length ?? 0) > members.length,
        active: activeKey !== null && keys.includes(activeKey),
        collapsed: toggled.has(collapseKey(section, groupId)) !== startsCollapsed(section),
        sharedWakeAt:
          section === "snoozed" && members.every((t) => t.snoozedUntil === members[0]!.snoozedUntil)
            ? (members[0]!.snoozedUntil ?? null)
            : null,
      };
      for (const key of keys) result.set(key, outline);
    }
  }
  return result;
}

const COLLAPSED_GROUPS_KEY = "t3code:sidebar:collapsed-groups";
const CollapsedGroupIds = Schema.Array(Schema.String);
const MAX_COLLAPSED_GROUPS = 200;
const NO_COLLAPSED_GROUPS: ReadonlyArray<string> = [];

/**
 * The sidebar's group outlines and the collapse state they depend on. This is a hook so that
 * its maps are frozen for the sidebar: a map built in the sidebar's render and read on both
 * sides of a hook call stops the compiler from caching the drag callbacks.
 */
export function useSidebarOutlines(input: {
  readonly sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[], string?]>;
  readonly routeKey: string | null;
  /** Every thread key the sections list, in order. */
  readonly threadKeys: readonly string[];
  /** The ones that stand at the top while they wait, where a closed group does not hide them. */
  readonly waitingKeys: ReadonlySet<string>;
  /** Every loaded settled thread, to tell a group the Settled page shows in part. */
  readonly settledThreads: readonly Thread[];
  /** Every loaded thread, so a heading finds its group's icon in a closed section. */
  readonly loadedThreads: readonly Thread[];
}) {
  const { routeKey, threadKeys, waitingKeys } = input;
  const [stored, setStored] = useLocalStorage(
    COLLAPSED_GROUPS_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroupIds,
  );
  const toggleGroup = (section: SidebarSection, groupId: string) => {
    const key = collapseKey(section, groupId);
    // The list can hide a group's threads, so ids it does not show stay saved. The cap bounds storage.
    setStored((ids) =>
      ids.includes(key)
        ? ids.filter((id) => id !== key)
        : [...ids, key].slice(-MAX_COLLAPSED_GROUPS),
    );
  };
  const outlines = sidebarOutlines(
    input.sections,
    new Set(stored),
    routeKey,
    input.settledThreads,
    input.loadedThreads,
  );
  return {
    /** By thread key. */
    outlines,
    /** By heading row id. */
    groupOutlines: new Map([...outlines.values()].map((outline) => [outline.id, outline])),
    /** By group id. A group with rows in two sections has two outlines; either names it. */
    groupOutlinesByGroup: new Map(
      [...outlines.values()].map((outline) => [outline.listGroupId, outline]),
    ),
    toggleGroup,
    /** Closes the groups of Pinned and Active, or only the ones of these sessions. */
    closeGroups: (threadKeys?: readonly string[]) =>
      setStored((ids) => {
        const chosen = threadKeys
          ? threadKeys.flatMap((key) => outlines.get(key) ?? [])
          : [...outlines.values()];
        const closed = chosen.flatMap(({ section, group }) =>
          startsCollapsed(section) ? [] : [collapseKey(section, group.id)],
        );
        return [...new Set([...ids, ...closed])].slice(-MAX_COLLAPSED_GROUPS);
      }),
    /** Opens the groups of Pinned and Active, or only the ones of these sessions. */
    openGroups: (threadKeys?: readonly string[]) => {
      const chosen = threadKeys
        ? threadKeys.flatMap((key) => outlines.get(key) ?? [])
        : [...outlines.values()];
      const opened = new Set(
        chosen.flatMap(({ section, group }) =>
          startsCollapsed(section) ? [] : [collapseKey(section, group.id)],
        ),
      );
      setStored((ids) => ids.filter((id) => !opened.has(id)));
    },
    // The open thread keeps its place in a collapsed group, so settling it finds the thread after it.
    orderedThreadKeys: threadKeys.filter(
      (key) => key === routeKey || waitingKeys.has(key) || !outlines.get(key)?.collapsed,
    ),
  };
}

export function SidebarThreadGroup(props: {
  outline: Outline;
  /** Collapsed, with the open session inside. Only the VS Code-like layout says so. */
  holdsOpen: boolean;
  canEdit: boolean;
  canSettle: boolean;
  canPin: boolean;
  /** Pins the threads under the heading, or in Pinned unpins every pinned thread of the group. */
  onPin: (outlineId: string) => void;
  /** Dragging the heading moves the group. */
  draggable: boolean;
  /** The drag left the list, so the heading stays in place. */
  contextDrag: boolean;
  onToggle: () => void;
  onSettle: () => void;
  timestampFormat: TimestampFormat;
  onSnooze: (choice: Pick<SnoozePreset, "snoozedUntil">) => void;
  onWake: () => void;
  onEdit: (action: "rename" | "dissolve") => void;
  /** Read when the menu opens: the projects and machines a new thread in the group can start in. */
  newThreadDestinations: () => readonly ThreadGroupDestination[];
  onNewThread: (projectRef: ScopedProjectRef) => void;
  sessionRow: boolean;
  /** Set for a group with a place of its own beside the sessions, whose row looks like theirs. */
  entry?: GroupRowDetails | undefined;
  /** The project it stands in, in a session list: the color of its line, and whether anything follows. */
  inProject?: { color: ProjectIconColor | undefined; inShelf?: boolean } | undefined;
  tint: ProjectIconColor | undefined;
}) {
  const gt = useGT();
  const { group, active, collapsed, members, id, section } = props.outline;
  const { inProject, entry, holdsOpen } = props;
  const settled = section === "settled";
  const snoozed = section === "snoozed";
  const m = useMessages();
  const [presets, setPresets] = useState<readonly SnoozePreset[]>([]);
  const [moves, setMoves] = useState({ up: false, down: false });
  const [destinations, setDestinations] = useState<readonly ThreadGroupDestination[]>([]);
  const { environmentId } = members[0]!;
  const [menuOpen, setMenuOpen] = useState(false);
  // Right click opens the menu at the pointer; the ⋯ button opens it under the button.
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  // Read when the menu opens and advanced only at the edges of a member's
  // queued-turn grace, the one clock input to whether the group may snooze. The
  // grace spans both sides of the message time, so a message dated ahead by
  // another device's clock enters it later.
  const [snoozeGateNowMs, setSnoozeGateNowMs] = useState(0);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  let snoozeGateEdgeAt: number | null = null;
  if (menuOpen && !snoozed) {
    for (const member of members) {
      const messageAt = Date.parse(member.latestUserMessageAt ?? "");
      if (Number.isNaN(messageAt)) continue;
      if (!hasQueuedTurnStart(member, { now: member.latestUserMessageAt ?? "" })) continue;
      // The grace holds through its last millisecond, so it ends one after.
      for (const edgeAt of [
        messageAt - QUEUED_TURN_START_GRACE_MS,
        messageAt + QUEUED_TURN_START_GRACE_MS + 1,
      ]) {
        if (edgeAt <= snoozeGateNowMs) continue;
        if (snoozeGateEdgeAt === null || edgeAt < snoozeGateEdgeAt) snoozeGateEdgeAt = edgeAt;
      }
    }
  }
  const snoozeGateEdgePassed = useDeadlinePassed(snoozeGateEdgeAt);
  if (snoozeGateEdgePassed && snoozeGateEdgeAt !== null) {
    const edgeAt = snoozeGateEdgeAt;
    // Reading the clock in the updater moves past every edge that passed meanwhile
    // (e.g. across a laptop sleep) in one step.
    setSnoozeGateNowMs(() => Math.max(Date.now(), edgeAt));
  }
  const prepareMenu = () => {
    const now = new Date();
    setSnoozeGateNowMs(now.getTime());
    setDestinations(props.newThreadDestinations());
    setMoves({
      up: entry?.movePin?.(id, -1, true) === true,
      down: entry?.movePin?.(id, 1, true) === true,
    });
    if (!snoozed) setPresets(resolveSnoozePresets(now, props.timestampFormat, environmentId, m));
  };
  const sharedWake = props.outline.sharedWakeAt;
  const localLastVisitedAtById = useUiStateStore((state) =>
    collapsed || entry ? state.threadLastVisitedAtById : null,
  );
  const headingStatus = localLastVisitedAtById
    ? resolveHeadingStatus(members, localLastVisitedAtById)
    : null;
  const status = headingStatus
    ? resolveThreadStatusPresentation(gt, { ...headingStatus, woke: false })
    : null;
  const pullRequestCount = threadGroupPullRequestCount(members);
  const pullRequestLabel = `${pullRequestCount}${props.outline.partial ? "+" : ""}`;
  const { listeners, node, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: props.draggable ? SIDEBAR_SORTABLE_DRAG_ENABLED : SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  const dragging = isDragging && !props.contextDrag;
  const offset = dragging ? (transform?.y ?? 0) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the lifted heading's offset to its member rows, so they move in the same frame
  useLayoutEffect(() => {
    const keys = new Set(
      members.map((t) => scopedThreadKey(scopeThreadRef(t.environmentId, t.id))),
    );
    for (
      let row = node.current?.nextElementSibling;
      row instanceof HTMLElement && keys.has(row.dataset.threadItem ?? "");
      row = row.nextElementSibling
    ) {
      if (offset === null) row.style.removeProperty(SIDEBAR_GROUP_DRAG_OFFSET);
      else row.style.setProperty(SIDEBAR_GROUP_DRAG_OFFSET, `${offset}px`);
    }
  }, [members, node, offset]);
  return (
    <li
      ref={setNodeRef}
      data-pinned-row={entry && section === "pinned" ? id : undefined}
      // The gap above is padding: the drag preview sums row heights and ignores margins.
      className={cn(
        "group/thread-group flex shrink-0 list-none items-center",
        entry
          ? cn(
              sidebarRowClassName(1),
              "sidebar-divider-ink after:border-sidebar-project-line",
              !collapsed && "after:start-6",
              holdsOpen && "sidebar-row-open-light-ink",
              "data-[pin-lifted]:opacity-35",
            )
          : props.sessionRow
            ? cn(
                "h-7.5 before:absolute before:end-0 before:inset-y-0 before:-z-10",
                sidebarRowClassName(inProject?.inShelf ? 2 : inProject ? 1 : 0),
                inProject?.inShelf
                  ? "before:start-6"
                  : inProject
                    ? "before:start-3"
                    : "before:start-0",
                holdsOpen
                  ? "sidebar-row-open-light-ink before:bg-sidebar-row-open-light"
                  : props.tint
                    ? projectIconTintClassName(props.tint)
                    : "before:bg-foreground/9",
              )
            : cn(
                "relative h-9 pt-1",
                props.tint &&
                  cn(
                    "isolate before:absolute before:inset-x-0 before:top-1 before:bottom-0 before:-z-10 before:rounded-t-md",
                    collapsed && "before:rounded-b-md",
                    projectIconTintClassName(props.tint),
                  ),
              ),
        dragging && "z-20 rounded-md bg-sidebar shadow-lg",
      )}
      style={{
        transform: props.contextDrag ? undefined : CSS.Translate.toString(transform),
        transition,
        visibility: !dragging && transform?.scaleY === 0 ? "hidden" : undefined,
      }}
      // React bubbles events from the portaled menu here; only the heading's own DOM counts.
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) listeners?.onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!event.currentTarget.contains(event.target as Node)) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        // The keyboard menu key reports no pointer position.
        setMenuPoint(
          event.clientX === 0 && event.clientY === 0
            ? { x: bounds.left, y: bounds.bottom }
            : { x: event.clientX, y: event.clientY },
        );
        prepareMenu();
        setMenuOpen(true);
      }}
    >
      {inProject ? <SidebarProjectStrip color={inProject.color} /> : null}
      {inProject?.inShelf ? <SidebarShelfStrip /> : null}
      {entry ? (
        <>
          <SidebarSectionStrip />
          <SidebarGroupGround color={props.tint} holdsOpen={holdsOpen} />
        </>
      ) : null}
      {entry ? (
        <SidebarGroupRow
          id={id}
          group={group}
          members={members}
          collapsed={collapsed}
          holdsOpen={holdsOpen}
          details={entry}
          pullRequestCount={pullRequestCount}
          statusLabel={status?.label ?? null}
          hintDisabled={menuOpen || isDragging}
          onToggle={props.onToggle}
        />
      ) : (
        <button
          type="button"
          data-sidebar-row={id}
          data-sidebar-parent={
            props.outline.folderRow ??
            (section === "active" || section === "pinned" ? undefined : `shelf:${section}`)
          }
          aria-expanded={!collapsed}
          aria-current={holdsOpen ? "true" : undefined}
          onClick={props.onToggle}
          className={cn(
            // The count ends where the rows' status icons end. A touch screen shows the menu button beside it.
            "flex h-full min-w-0 flex-1 cursor-pointer select-none items-center gap-2 pe-2.5 any-pointer-coarse:pe-9 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            !holdsOpen && "hover:bg-sidebar-row-hover",
            // Its arrow stands where those of the sessions beside it do.
            props.sessionRow ? "ps-1.5 pb-0.5" : "rounded-md ps-1.5",
            active
              ? "text-sidebar-foreground"
              : "text-sidebar-foreground/75 hover:text-sidebar-foreground",
          )}
        >
          <ChevronDownIcon
            className={cn("size-3 shrink-0 text-icon-muted", collapsed && "-rotate-90")}
          />
          {group.icon ? (
            <ThreadGroupIcon icon={group.icon} className="size-4 shrink-0" />
          ) : props.sessionRow ? (
            <LayersIcon aria-hidden className="size-4 shrink-0" />
          ) : null}
          <SharedTooltipTrigger
            render={
              <span
                ref={(name) => {
                  if (name === null) return;
                  return observeResize(name, () =>
                    setCutOffName(name.scrollWidth > name.clientWidth ? group.name : null),
                  );
                }}
                className="min-w-0 flex-1 truncate"
                dir={textDirection(group.name)}
              />
            }
            label={group.name}
            align="start"
            disabled={cutOffName !== group.name || isDragging || menuOpen}
          >
            {group.name}
          </SharedTooltipTrigger>
          {sharedWake ? (
            <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-info-foreground">
              <ClockIcon className="size-3" />
              <SnoozeWakeLabel snoozedUntil={sharedWake} />
            </span>
          ) : null}
          {pullRequestCount > 0 ? (
            <span className="flex shrink-0 items-center gap-0.5 text-xs font-normal text-secondary-label tabular-nums">
              <PullRequestGlyph.pullRequest aria-hidden className="size-3" />
              <span aria-hidden>{pullRequestLabel}</span>
              <span className="sr-only">{gt`Pull requests: ${{ count: pullRequestLabel }}`}</span>
            </span>
          ) : null}
          <span
            className={cn(
              "flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-has-[[data-sidebar-action-for]:focus-visible]/thread-group:opacity-0 not-any-pointer-coarse:group-any-hover/thread-group:opacity-0",
              menuOpen && "not-any-pointer-coarse:opacity-0",
            )}
          >
            {status ? (
              <>
                <TopStatusIcon
                  icon={status.icon}
                  className={status.icon === "waiting" ? "text-info-foreground" : status.className}
                />
                <span className="sr-only">{status.label}</span>
              </>
            ) : (
              <>
                {members.length}
                {props.outline.partial ? "+" : null}
              </>
            )}
          </span>
        </button>
      )}
      <Menu
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) {
            setMenuPoint(null);
            prepareMenu();
          }
          setMenuOpen(open);
        }}
      >
        {/* Sits over the count, which hides while this shows. The open menu takes the hover. */}
        {entry ? null : (
          <span
            className={cn(
              "absolute right-0.5 bottom-0 flex items-center opacity-0 group-any-hover/thread-group:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
              props.sessionRow ? "top-0" : "top-1",
              menuOpen && "opacity-100",
            )}
          >
            <MenuTrigger
              render={
                <Button
                  data-sidebar-action-for={id}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Group actions for ${{ name: group.name }}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
          </span>
        )}
        <MenuPopup
          align={menuPoint ? "start" : "end"}
          {...(menuPoint
            ? {
                sideOffset: 0,
                anchor: {
                  getBoundingClientRect: () =>
                    DOMRect.fromRect({ x: menuPoint.x, y: menuPoint.y, width: 0, height: 0 }),
                },
              }
            : {})}
        >
          {destinations.length > 1 ? (
            <MenuSub>
              <MenuSubTrigger>
                <SquarePenIcon />
                <T>New thread in group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {destinations.map(({ projectRef, projectLabel, environmentLabel }) => (
                  <MenuItem
                    key={`${projectRef.environmentId}:${projectRef.projectId}`}
                    onClick={() => props.onNewThread(projectRef)}
                  >
                    {projectLabel}
                    {environmentLabel ? <MenuItemDetail>{environmentLabel}</MenuItemDetail> : null}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          ) : (
            <MenuItem
              disabled={destinations.length === 0}
              onClick={() => {
                const [destination] = destinations;
                if (destination) props.onNewThread(destination.projectRef);
              }}
            >
              <SquarePenIcon />
              <T>New thread in group</T>
            </MenuItem>
          )}
          <MenuSeparator />
          {threadGroupPinnable(section) ? (
            <MenuItem disabled={!props.canPin} onClick={() => props.onPin(id)}>
              {section === "pinned" ? <PinOffIcon /> : <PinIcon />}
              {section === "pinned" ? <T>Unpin group</T> : <T>Pin group</T>}
            </MenuItem>
          ) : null}
          {entry?.movePin ? (
            <>
              <MenuItem disabled={!moves.up} onClick={() => entry.movePin?.(id, -1)}>
                <ArrowUpIcon />
                <T>Move up</T>
              </MenuItem>
              <MenuItem disabled={!moves.down} onClick={() => entry.movePin?.(id, 1)}>
                <ArrowDownIcon />
                <T>Move down</T>
              </MenuItem>
            </>
          ) : null}
          <MenuItem disabled={!props.canSettle} onClick={props.onSettle}>
            {settled ? <Undo2Icon /> : <CircleCheckIcon />}
            {settled ? <T>Reopen group</T> : <T>Settle group</T>}
          </MenuItem>
          {snoozed ? (
            <MenuItem disabled={!props.canSettle} onClick={props.onWake}>
              <AlarmClockOffIcon />
              <T>Wake group</T>
            </MenuItem>
          ) : (
            <MenuSub>
              <MenuSubTrigger
                disabled={
                  !props.canSettle || !members.every((t) => canSnooze(t, { now: snoozeGateNow }))
                }
              >
                <ClockIcon />
                <T>Snooze group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {presets.map((preset) => (
                  <MenuItem
                    key={preset.id}
                    onClick={() => {
                      const choice = pickSnoozePreset(
                        presets,
                        preset.id,
                        props.timestampFormat,
                        environmentId,
                        m,
                      );
                      if (choice) props.onSnooze(choice);
                    }}
                  >
                    {preset.label}
                    <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
                  </MenuItem>
                ))}
                {presets.length ? <MenuSeparator /> : null}
                <MenuItem
                  onClick={async () => {
                    const choice = await requestCustomSnooze();
                    if (choice) props.onSnooze(choice);
                  }}
                >
                  <T>Custom…</T>
                </MenuItem>
              </MenuSubPopup>
            </MenuSub>
          )}
          <MenuSeparator />
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("rename")}>
            <PencilIcon />
            <T>Edit group</T>
          </MenuItem>
          <GroupStatusMenuItem groupId={group.id} environmentId={environmentId} />
          <GroupNotesMenu group={group} />
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("dissolve")}>
            <UngroupIcon />
            <T>Ungroup threads</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}
