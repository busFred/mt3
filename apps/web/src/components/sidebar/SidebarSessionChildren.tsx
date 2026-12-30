import { useAtomMount, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  BanIcon,
  BotIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CircleIcon,
  FileChartColumnIcon,
  GlobeIcon,
  ListTodoIcon,
  type LucideIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PauseIcon,
  ServerIcon,
  TerminalIcon,
} from "lucide-react";
import { serverEnvironment } from "~/state/server";
import { environmentSummaries } from "~/state/presentation";
import {
  use,
  useEffect,
  useState,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { type ThreadMenuPlace, useSideChatMenu } from "~/hooks/useThreadActionMenu";
import { cn } from "~/lib/utils";
import { rightPanelHostRef } from "~/rightPanelStore";
import { activePreviewSessionsAtom } from "~/previewStateStore";
import { findLatestTaskList } from "~/session-logic";
import { previewEnvironment } from "~/state/preview";
import { environmentShell } from "~/state/shell";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { sessionUpdateListsAtom, sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { environmentThreadDetails, environmentThreadShells, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { useUiStateStore } from "~/uiStateStore";
import {
  compareTaskRows,
  type MachineTask,
  taskSession,
} from "../scheduledTasks/scheduledTasks.logic";
import { useTaskMenu } from "../scheduledTasks/useTaskMenu";
import { ScheduledRelativeLabel } from "../settings/ScheduledRelativeLabel";
import { TASK_STEP_STATUS_LABEL } from "../chat/ThreadDetailsTasks";
import { startSidebarChatDrag } from "../chat/threadContextDrag";
import { SESSION_ROW_START, type SessionRowPlace } from "./sessionRowStart";
import {
  SECTION_SEPARATOR_CLASS_NAME,
  SIDEBAR_CHILD_ROW_CLASS_NAME,
  SIDEBAR_HOLDS_OPEN_CLASS_NAME,
  sidebarOpenRowClassName,
  SidebarSectionLine,
} from "./SidebarSectionLine";
import { threadRelationshipStatusLabel } from "../chat/ThreadRelationshipIcon";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "../ThreadHoverCard";
import { openDiscoveredPort } from "../preview/openDiscoveredPort";
import { showPreviewTab } from "../preview/showPreviewPopup";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { resolveSidebarStatusDot, SidebarRowEnd, SidebarRowTitle } from "./SidebarStatusDot";
import { ThreadTitleInput } from "../ThreadTitleInput";
import { useIsClickedRow } from "./clickedRow";
import { useSessionChoice } from "./openSessions";
import { SidebarUpdateRow, useUpdateRows } from "./SidebarUpdateRows";
import { ThreadSectionsContext } from "./threadSectionsContext";
import {
  RelativeTimeLabel,
  resolveSidebarThreadStatus,
  type SidebarProviderEntry,
  SidebarRowTime,
} from "./SidebarThreadRow";
import {
  deriveSessionBrowserTabs,
  deriveSessionServers,
  deriveSidebarSessionChildren,
  groupSessionThreads,
  reuseUnchangedLists,
  sameItems,
  sameSessionBrowserTab,
  sameSessionServer,
  sameSessionTaskStep,
  type SessionBrowserTab,
  type SessionServer,
  type SessionTaskStep,
} from "./sidebarSessionChildren.logic";
import { DoneIcon } from "~/components/ui/done-icon";

export const sessionChildrenAtom = Atom.make((get) => {
  const next = deriveSidebarSessionChildren(
    get(environmentThreadShells.quietThreadShellsAtom),
    get(environmentThreadShells.delegatedUnderParentAtom),
  );
  const previous = Option.getOrUndefined(get.self<typeof next>());
  for (const [key, children] of next.childrenBySession) {
    const prior = previous?.childrenBySession.get(key);
    if (prior && arrayElementsEqual(prior, children)) next.childrenBySession.set(key, prior);
  }
  return next;
});
export const sessionTasksAtom = Atom.make((get) => {
  const { sessionByChild } = get(sessionChildrenAtom);
  const tasksBySession = new Map<string, MachineTask[]>();
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
    const data = AsyncResult.getOrElse(result, () => null);
    for (const task of data?.tasks ?? []) {
      const entry = { environmentId, task };
      const thread = taskSession(entry);
      if (thread === null) continue;
      const threadKey = scopedThreadKey(thread);
      const key = sessionByChild.get(threadKey) ?? threadKey;
      const tasks = tasksBySession.get(key);
      if (tasks) tasks.push(entry);
      else tasksBySession.set(key, [entry]);
    }
  }
  for (const tasks of tasksBySession.values()) {
    tasks.sort((left, right) => compareTaskRows(left.task, right.task));
  }
  return reuseUnchangedLists(
    Option.getOrUndefined(get.self<ReadonlyMap<string, readonly MachineTask[]>>()),
    tasksBySession,
    (left, right) => left.environmentId === right.environmentId && left.task === right.task,
  );
});
const sessionBrowserTabsAtom = Atom.make((get) =>
  reuseUnchangedLists(
    Option.getOrUndefined(get.self<ReadonlyMap<string, readonly SessionBrowserTab[]>>()),
    deriveSessionBrowserTabs(
      get(activePreviewSessionsAtom),
      get(sessionChildrenAtom).sessionByChild,
    ),
    sameSessionBrowserTab,
  ),
);
// A machine looks for servers only while someone follows it, so the list follows those with a
// session in it: one subscription each, however many sessions, and an answer only on a change.
const sessionServersAtom = Atom.make((get) => {
  const { sessionByChild, sessionEnvironmentIds } = get(sessionChildrenAtom);
  const serversBySession = new Map<string, SessionServer[]>();
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    if (!sessionEnvironmentIds.has(environmentId)) continue;
    const result = get(previewEnvironment.discoveredServers({ environmentId, input: {} }));
    const servers = AsyncResult.getOrElse(result, () => null)?.servers ?? [];
    for (const [key, list] of deriveSessionServers(environmentId, servers, sessionByChild)) {
      serversBySession.set(key, [...(serversBySession.get(key) ?? []), ...list]);
    }
  }
  return reuseUnchangedLists(
    Option.getOrUndefined(get.self<ReadonlyMap<string, readonly SessionServer[]>>()),
    serversBySession,
    sameSessionServer,
  );
});
// Read only for a thread whose detail is already loaded; reading loads it.
const sessionTaskStepsAtom = Atom.family((threadKey: string) => {
  const ref = parseScopedThreadKey(threadKey);
  return Atom.make((get): readonly SessionTaskStep[] | null => {
    const projection = ref ? get(environmentThreadDetails.quietThreadAtom(ref)) : null;
    const steps = projection
      ? (findLatestTaskList(projection.projection)?.steps.map(({ id, text, status }) => ({
          id,
          text,
          status,
        })) ?? [])
      : null;
    const previous = Option.getOrNull(get.self<readonly SessionTaskStep[] | null>());
    return previous && steps && sameItems(previous, steps, sameSessionTaskStep) ? previous : steps;
  });
});
/**
 * How many tasks each session had while it was open, for servers that do not say it with the
 * session: its arrow would leave with the click that opens another session.
 */
const seenTaskCountsAtom = Atom.make<ReadonlyMap<string, number>>(new Map()).pipe(Atom.keepAlive);
/** Finished helpers come only with the family of an open session; the server names who has some. */
const threadsWithSubagentsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get): readonly ThreadId[] =>
      Option.getOrNull(get(environmentShell.stateValueAtom(environmentId)).snapshot)
        ?.threadsWithSubagents ?? NO_ITEMS,
  ),
);
const reuseSameKeys = (
  previous: ReadonlySet<string> | undefined,
  next: ReadonlySet<string>,
): ReadonlySet<string> =>
  previous && previous.size === next.size && [...next].every((key) => previous.has(key))
    ? previous
    : next;
const NO_ITEMS: readonly never[] = [];
const noTaskStepsAtom = Atom.make(null);
// Each row reads its own lists, so a changed tab title or task re-renders only that row.
const sessionBrowserTabsForAtom = Atom.family((sessionKey: string) =>
  Atom.make((get) => get(sessionBrowserTabsAtom).get(sessionKey) ?? NO_ITEMS),
);
const sessionServersForAtom = Atom.family((sessionKey: string) =>
  Atom.make((get) => get(sessionServersAtom).get(sessionKey) ?? NO_ITEMS),
);
// Its own atom, so that a page that changes in some session does not read the other lists again.
const sessionsWithUpdatesAtom = Atom.make((get): ReadonlySet<string> => {
  const keys = new Set<string>();
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    for (const threadId of get(sessionUpdateListsAtom(environmentId))?.keys() ?? []) {
      keys.add(scopedThreadKey(scopeThreadRef(environmentId, threadId)));
    }
  }
  return reuseSameKeys(Option.getOrUndefined(get.self<ReadonlySet<string>>()), keys);
});
/**
 * The sessions with browser tabs, servers, tasks, helpers or update pages, keyed by the session
 * whose detail is loaded, or "". It changes only as a session gains or loses items, so the
 * sidebar knows which rows get controls without following their contents.
 */
export const sessionItemKeysAtom = Atom.family((taskSessionKey: string) =>
  Atom.make((get): ReadonlySet<string> => {
    const keys = new Set(get(sessionsWithUpdatesAtom));
    for (const key of get(sessionBrowserTabsAtom).keys()) keys.add(key);
    for (const key of get(sessionServersAtom).keys()) keys.add(key);
    for (const key of get(seenTaskCountsAtom).keys()) keys.add(key);
    for (const connected of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
      for (const threadId of get(threadsWithSubagentsAtom(connected))) {
        keys.add(scopedThreadKey(scopeThreadRef(connected, threadId)));
      }
    }
    if (taskSessionKey && get(sessionTaskStepsAtom(taskSessionKey))?.length) {
      keys.add(taskSessionKey);
    }
    return reuseSameKeys(Option.getOrUndefined(get.self<ReadonlySet<string>>()), keys);
  }),
);
const disabledSessionChildrenAtom = Atom.make(null);

function useSidebarSessionFamily(sessionKey: string | null) {
  const ref = sessionKey === null ? null : parseScopedThreadKey(sessionKey);
  useAtomMount(
    ref === null
      ? disabledSessionChildrenAtom
      : threadFamilies.mountAtom(ref.environmentId, ref.threadId, "sidebar-session"),
  );
}

type TodoProgress = NonNullable<OrchestrationV2ThreadShell["todoProgress"]>;

export type SidebarSessionChildrenProps = {
  sessionKey: string;
  threads: readonly EnvironmentThreadShell[];
  tasks: readonly MachineTask[];
  browserTabs: readonly SessionBrowserTab[];
  servers: readonly SessionServer[];
  taskSteps: readonly SessionTaskStep[];
  /** How far the to-do list is, known before its steps are read. */
  todoProgress: TodoProgress | undefined;
  activeChildKey: string | null;
  // The open session's family is already mounted; any other session mounts it while expanded.
  familyMounted: boolean;
  providerEntries: ReadonlyMap<string, ReadonlyMap<string, SidebarProviderEntry>>;
  onNavigate: (event: MouseEvent, ref: ScopedThreadRef) => void;
  isGroupOpen: (group: string) => boolean;
  onToggleGroup: (group: string) => void;
  place: SessionRowPlace;
  sectionThreadCount: number;
  /** The open thread, while one of the sections lists it. */
  sectionRevealKey: string | null;
};

export function SidebarSessionFamily(props: {
  sessionKey: string | null;
  /** The session whose detail the chat loaded. */
  tasksKey: string | null;
}) {
  const { tasksKey } = props;
  useSidebarSessionFamily(props.sessionKey);
  const count = useAtomValue(
    tasksKey === null ? noTaskStepsAtom : sessionTaskStepsAtom(tasksKey),
    countTasks,
  );
  const setSeen = useAtomSet(seenTaskCountsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps what the server told about the open session after it is closed
  useEffect(() => {
    if (tasksKey === null || count === null) return;
    setSeen((seen) => {
      if ((seen.get(tasksKey) ?? 0) === count) return seen;
      const next = new Map(seen);
      if (count > 0) next.set(tasksKey, count);
      else next.delete(tasksKey);
      return next;
    });
  }, [tasksKey, count, setSeen]);
  return null;
}

export type SidebarSessionControlsProps = Omit<
  SidebarSessionChildrenProps,
  "browserTabs" | "servers" | "taskSteps" | "isGroupOpen" | "onToggleGroup"
> & {
  /** Set on the open session's row, whose detail the chat already loaded. */
  tasksLoaded: boolean;
  /** The blue of the open session under the arrow. */
  openTone: "clicked" | "light" | null;
};

export function SidebarSessionControls(props: SidebarSessionControlsProps) {
  const gt = useGT();
  const browserTabs = useAtomValue(sessionBrowserTabsForAtom(props.sessionKey));
  const servers = useAtomValue(sessionServersForAtom(props.sessionKey));
  // Only the user opens a session: a chat that is shown or asks for something never does.
  const choice = useSessionChoice(props.sessionKey);
  const chatsExpanded = choice.open;
  const isGroupOpen = (group: string) =>
    choice.groups[group] ??
    (group.startsWith(LABELLED_SECTION_PREFIX) && !group.endsWith(SETTLED_SUFFIX));
  const seenTasks = useAtomValue(seenTaskCountsAtom).get(props.sessionKey) ?? 0;
  const saidTasks = props.todoProgress?.total ?? 0;
  // The steps come with the whole chat, so a count the server gave waits for the user to ask.
  const readsSteps =
    props.tasksLoaded ||
    (chatsExpanded && (saidTasks > 0 ? isGroupOpen(TODO_GROUP) : seenTasks > 0));
  const loadedSteps = useAtomValue(
    readsSteps ? sessionTaskStepsAtom(props.sessionKey) : noTaskStepsAtom,
  );
  const taskSteps = loadedSteps ?? NO_ITEMS;
  const updateCount = useAtomValue(sessionUpdateRowsAtom(props.sessionKey), countListed);
  const nestedCount =
    updateCount +
    props.sectionThreadCount +
    props.threads.length +
    props.tasks.length +
    browserTabs.length +
    servers.length +
    (loadedSteps?.length ?? (saidTasks || seenTasks));
  // Finished helpers are counted once the session is open.
  const chatsLabel =
    nestedCount === 0
      ? chatsExpanded
        ? gt`Hide items`
        : gt`Show items`
      : chatsExpanded
        ? gt`Hide items (${{ count: nestedCount }})`
        : gt`Show items (${{ count: nestedCount }})`;
  return (
    <>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            aria-expanded={chatsExpanded}
            aria-label={chatsLabel}
            data-sidebar-action-for={props.sessionKey}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              choice.setOpen(!chatsExpanded);
            }}
            className={cn(
              "z-10 flex cursor-pointer items-start justify-end pt-1.75 text-secondary-label outline-none [grid-area:1/1] hover:bg-sidebar-foreground/15 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              SESSION_ROW_START[props.place].arrow,
              props.openTone === "clicked" && "sidebar-row-open-ink",
              props.openTone === "light" && "text-sidebar-foreground",
            )}
          />
        }
        label={chatsLabel}
      >
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform", chatsExpanded && "rotate-90")}
        />
      </SharedTooltipTrigger>
      {chatsExpanded ? (
        <>
          <span
            aria-hidden
            className="pointer-events-none z-10 self-end border-b border-sidebar-border [grid-area:1/1]"
          />
          <SidebarSessionChildren
            {...props}
            browserTabs={browserTabs}
            servers={servers}
            taskSteps={taskSteps}
            todoProgress={loadedSteps === null ? props.todoProgress : progressOf(loadedSteps)}
            isGroupOpen={isGroupOpen}
            onToggleGroup={(group) => choice.setGroupOpen(group, !isGroupOpen(group))}
          />
        </>
      ) : null}
    </>
  );
}

const countListed = (rows: readonly SessionUpdateRow[]) =>
  rows.filter((row) => !row.isArchived).length;
const progressOf = (steps: readonly SessionTaskStep[]): TodoProgress => ({
  done: steps.filter((step) => step.status === "completed").length,
  total: steps.length,
});
const countTasks = (steps: readonly unknown[] | null) => steps?.length ?? null;

const PAGE_SIZE = 50;

const LABELLED_SECTION_PREFIX = "section:";
const SETTLED_SUFFIX = ":settled";
const TODO_GROUP = "tasks";
const labelledSectionId = (name: string) => `${LABELLED_SECTION_PREFIX}${name}`;

const threadRowKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

type SessionItemRowProps = {
  rowKey: string;
  groupKey: string;
  icon?: ReactNode;
  title: string;
  status: ReactNode;
  /** Why the row cannot act; it stays focusable so its tooltip can say so. */
  disabledReason?: string | undefined;
  onClick?: (event: MouseEvent) => void;
  onContextMenu?: (event: MouseEvent) => void;
};

// Each server's machine grants preview access separately, so each row reads its own.
function SessionServerRow(props: SessionItemRowProps & { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { environmentId, ...row } = props;
  const canOpen = useAtomValue(previewEnvironment.open.permissionAtom(environmentId));
  return (
    <SessionItemRow
      {...row}
      disabledReason={
        canOpen
          ? undefined
          : gt`Pair this client again with preview access to control browser previews.`
      }
    />
  );
}

function SessionTaskRow({ environmentId, task, groupKey }: MachineTask & { groupKey: string }) {
  const gt = useGT();
  const { edit, openMenu } = useTaskMenu(environmentId, task);
  return (
    <SessionItemRow
      rowKey={`${groupKey}:task:${environmentId}:${task.id}`}
      groupKey={groupKey}
      title={task.title}
      status={
        task.blockedByPolicy !== undefined ? (
          <RowState icon={BanIcon} label={task.blockedByPolicy} />
        ) : !task.enabled ? (
          <RowState
            icon={PauseIcon}
            label={
              task.pausedWhileSettled === true
                ? gt({ context: "automation state" })`paused while the thread is settled`
                : gt({ context: "automation state" })`paused`
            }
          />
        ) : task.nextRunAt ? (
          <ScheduledRelativeLabel value={task.nextRunAt} />
        ) : null
      }
      onClick={edit}
      onContextMenu={(event) => void openMenu(event)}
    />
  );
}

function SessionItemRow(props: SessionItemRowProps) {
  const content = (
    <>
      {props.icon}
      <SidebarRowTitle
        end={
          props.status ? (
            <span className="truncate text-xs leading-4.5 text-secondary-label">
              {props.status}
            </span>
          ) : null
        }
      >
        <span className="block" dir={textDirection(props.title)}>
          {props.title}
        </span>
      </SidebarRowTitle>
    </>
  );
  return (
    <>
      {props.onClick ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-sidebar-row={props.rowKey}
              data-sidebar-parent={props.groupKey}
              aria-disabled={props.disabledReason ? true : undefined}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={props.disabledReason ? undefined : props.onClick}
              onContextMenu={props.onContextMenu}
              className={cn(
                SIDEBAR_CHILD_ROW_CLASS_NAME,
                "aria-disabled:cursor-default aria-disabled:opacity-60",
              )}
            />
          }
          label={props.disabledReason}
          disabled={!props.disabledReason}
        >
          {content}
        </SharedTooltipTrigger>
      ) : (
        <div
          data-sidebar-row={props.rowKey}
          data-sidebar-parent={props.groupKey}
          tabIndex={0}
          className={cn(SIDEBAR_CHILD_ROW_CLASS_NAME, "cursor-default")}
        >
          {content}
        </div>
      )}
    </>
  );
}

const stopPropagation = (event: SyntheticEvent) => event.stopPropagation();
// A nested session row takes its own drags and file drops; the row around it must not take them too.
const KEEPS_OWN_DRAGS = {
  onPointerDown: stopPropagation,
  onDragEnter: stopPropagation,
  onDragOver: stopPropagation,
  onDragLeave: stopPropagation,
  onDrop: stopPropagation,
};

type SectionProps = {
  sessionKey: string;
  sectionKey: string;
  expanded: boolean;
  onToggle: () => void;
  settledOpen: boolean;
  onToggleSettled: () => void;
};

const updateRowKey = (row: SessionUpdateRow) => row.id;

/** The pages an agent keeps about the session's topics. It reads them itself, as they change often. */
function SessionUpdates(props: {
  sessionKey: string;
  session: ScopedThreadRef;
  sectionProps: SectionProps;
}) {
  const gt = useGT();
  const { open, settled, unseen, moveRow } = useUpdateRows(props.sessionKey, props.session);
  return (
    <SessionSection
      {...props.sectionProps}
      icon={FileChartColumnIcon}
      label={gt({ context: "pages an agent keeps for the user about a session" })`Updates`}
      items={open}
      settledItems={settled}
      closedTag={
        unseen > 0 ? (
          <Badge variant="outline">{gt({
            context: "how many update pages are new or changed",
          })`${{ count: unseen }} new`}</Badge>
        ) : null
      }
      itemKey={updateRowKey}
      renderItem={(row, groupKey) => (
        <SidebarUpdateRow
          threadRef={props.session}
          row={row}
          groupKey={groupKey}
          onMove={row.isSettled ? null : moveRow}
        />
      )}
    />
  );
}

function LabelledSections(props: {
  sessionKey: string;
  revealKey: string | null;
  sectionProps: (id: string) => SectionProps;
}) {
  const { sectionsOf, renderThread } = use(ThreadSectionsContext);
  return sectionsOf(props.sessionKey).map((section) => (
    <SessionSection
      key={section.name}
      {...props.sectionProps(labelledSectionId(section.name))}
      icon={MessagesSquareIcon}
      label={section.name}
      items={section.open}
      settledItems={section.settled}
      drawsOwnLine
      revealKey={props.revealKey}
      itemKey={threadRowKey}
      renderItem={(thread, parentRowId) => (
        <ul role="presentation" {...KEEPS_OWN_DRAGS}>
          {renderThread(thread, parentRowId)}
        </ul>
      )}
    />
  ));
}

const TASK_STEP_ICON = {
  completed: <DoneIcon aria-hidden className="size-3.5" />,
  running: <CircleDotIcon aria-hidden className="size-3.5 text-primary" />,
  pending: <CircleIcon aria-hidden className="size-3.5 opacity-50" />,
} satisfies Record<SessionTaskStep["status"], ReactNode>;

const TASK_STEP_PLACE = <span className="mt-0.5 inline-flex shrink-0" />;

/** A state at the end of a row: an icon, with its words in the hint and for screen readers. */
function RowState(props: { icon: LucideIcon; label: string }) {
  return (
    <SharedTooltipTrigger render={<span className="flex h-4.5 items-center" />} label={props.label}>
      <props.icon aria-hidden className="size-3.5" />
      <span className="sr-only">{props.label}</span>
    </SharedTooltipTrigger>
  );
}

/** A side chat or subagent: the same title, dot and time as a session's own row. */
function SessionThreadRow(props: {
  thread: EnvironmentThreadShell;
  groupKey: string;
  active: boolean;
  provider: SidebarProviderEntry | null;
  onNavigate: SidebarSessionChildrenProps["onNavigate"];
  onContextMenu:
    | ((ref: ScopedThreadRef, event: MouseEvent, place: ThreadMenuPlace) => void)
    | undefined;
}) {
  const { thread, provider } = props;
  const gt = useGT();
  const messages = useMessages();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const key = scopedThreadKey(ref);
  const isClicked = useIsClickedRow(key, props.active);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const { isUnread, topStatus } = resolveSidebarThreadStatus(thread, lastVisitedAt, null, gt);
  const statusLabel =
    topStatus?.label ??
    threadRelationshipStatusLabel(
      thread.source.activityRunStatus ?? thread.source.status ?? "idle",
      messages,
    );
  const providerLabel =
    provider?.displayName ?? thread.runtime?.providerName ?? thread.providerInstanceId;
  const [renaming, setRenaming] = useState(false);
  const dot = resolveSidebarStatusDot({ ...thread, lastVisitedAt }, isUnread);
  if (renaming) {
    return (
      <div className={SIDEBAR_CHILD_ROW_CLASS_NAME} onPointerDown={stopPropagation}>
        <ThreadTitleInput threadRef={ref} title={thread.title} onDone={() => setRenaming(false)} />
        <SidebarRowEnd dot={dot} />
      </div>
    );
  }
  return (
    <ThreadHoverCardTrigger
      card={
        <ThreadHoverCard title={thread.title}>
          <div>{statusLabel}</div>
          <div>{providerLabel}</div>
        </ThreadHoverCard>
      }
      render={
        <button
          type="button"
          aria-label={[thread.title, statusLabel, providerLabel].join(", ")}
          aria-current={props.active ? "page" : undefined}
          data-sidebar-row={key}
          data-sidebar-parent={props.groupKey}
          onPointerDown={(event) => {
            event.stopPropagation();
            startSidebarChatDrag(event.nativeEvent, ref, thread.title);
          }}
          onClick={(event) => props.onNavigate(event, ref)}
          onDoubleClick={(event) => props.onNavigate(event, ref)}
          onAuxClick={(event) => props.onNavigate(event, ref)}
          onContextMenu={(event) =>
            props.onContextMenu?.(ref, event, { onStartRename: () => setRenaming(true) })
          }
          onKeyDown={props.onContextMenu ? openContextMenuFromKeyboard : undefined}
          className={cn(
            SIDEBAR_CHILD_ROW_CLASS_NAME,
            props.active && sidebarOpenRowClassName(isClicked),
          )}
        />
      }
    >
      <SidebarRowTitle
        end={
          <SidebarRowTime dot={dot}>
            <RelativeTimeLabel
              timestamp={
                thread.settledOverride === "settled"
                  ? resolveSettledThreadTimestamp(thread)
                  : resolveThreadActivityTimestamp(thread)
              }
            />
          </SidebarRowTime>
        }
      >
        <span className="block" dir={textDirection(thread.title)}>
          {thread.title}
        </span>
      </SidebarRowTitle>
    </ThreadHoverCardTrigger>
  );
}

/** Rows a page at a time, so a long list mounts only what the user asked to see. */
function SessionSectionRows<A>(props: {
  parentKey: string;
  items: readonly A[];
  /** Its rows are session rows, which bring their line and separator along. */
  drawsOwnLine?: boolean | undefined;
  /** An item the list mounts wherever it stands. */
  revealKey?: string | null | undefined;
  itemKey: (item: A) => string;
  renderItem: (item: A, parentKey: string) => ReactNode;
}) {
  const gt = useGT();
  const { parentKey, items, revealKey = null } = props;
  const [pagedLimit, setLimit] = useState(PAGE_SIZE);
  const revealIndex =
    revealKey === null ? -1 : items.findIndex((item) => props.itemKey(item) === revealKey);
  const limit = Math.max(pagedLimit, revealIndex + 1);
  const more = Math.min(PAGE_SIZE, items.length - limit);
  return (
    <>
      {items.slice(0, limit).map((item) => (
        <li
          key={props.itemKey(item)}
          className={
            props.drawsOwnLine ? "-ms-px [&:first-child>*]:before:start-0" : SECTION_ITEM_CLASS
          }
        >
          {props.drawsOwnLine ? null : <SidebarSectionLine />}
          {props.renderItem(item, parentKey)}
        </li>
      ))}
      {more > 0 ? (
        <li className={SECTION_ITEM_CLASS}>
          <SidebarSectionLine />
          <button
            type="button"
            data-sidebar-row={`${parentKey}:more`}
            data-sidebar-parent={parentKey}
            onPointerDown={(event) => event.stopPropagation()}
            className={cn(SIDEBAR_CHILD_ROW_CLASS_NAME, "text-sidebar-muted-foreground")}
            onClick={() => setLimit(limit + PAGE_SIZE)}
          >{gt`Show ${{ count: more }} more`}</button>
        </li>
      ) : null}
    </>
  );
}

// The first one's line closes the heading, so it reaches the line the heading hangs on.
const SECTION_ITEM_CLASS = cn("first:before:start-0", SECTION_SEPARATOR_CLASS_NAME);
/** A line above each heading but the first, which stands under the session's own line. */
const SECTION_HEADING_CLASS =
  "relative not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:z-10 not-first:before:border-t not-first:before:border-sidebar-border";

/** One heading under a session with its rows, and the settled ones folded into a last line. */
function SessionSection<A>(props: {
  sessionKey: string;
  sectionKey: string;
  icon: LucideIcon;
  label: string;
  items: readonly A[];
  /** Shows the heading before its rows are read. */
  hasUnreadItems?: boolean | undefined;
  settledItems?: readonly A[];
  badge?: string | undefined;
  badgeClassName?: string | undefined;
  /** Stands at the end of the heading while the section is closed. */
  closedTag?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  settledOpen: boolean;
  onToggleSettled: () => void;
  /** Its rows are session rows, which bring their line and separator along. */
  drawsOwnLine?: boolean | undefined;
  /** The open item, which has the color of this heading while it is folded. */
  revealKey?: string | null | undefined;
  itemKey: (item: A) => string;
  renderItem: (item: A, parentKey: string) => ReactNode;
}) {
  const { icon: Icon, sectionKey, items, settledItems = NO_ITEMS, expanded } = props;
  const { revealKey = null, settledOpen } = props;
  if (items.length + settledItems.length === 0 && !props.hasUnreadItems) return null;
  const settledKey = `${sectionKey}:settled`;
  const isOpenItem = (item: A) => revealKey !== null && props.itemKey(item) === revealKey;
  const holdsOpen = !expanded && (items.some(isOpenItem) || settledItems.some(isOpenItem));
  const settledHoldsOpen = !settledOpen && settledItems.some(isOpenItem);
  const count = props.badge ?? (items.length > 0 ? items.length : null);
  return (
    <li className={SECTION_HEADING_CLASS}>
      <button
        type="button"
        data-sidebar-row={sectionKey}
        data-sidebar-parent={props.sessionKey}
        aria-expanded={expanded}
        aria-current={holdsOpen ? "true" : undefined}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={props.onToggle}
        className={cn(
          "flex w-full cursor-pointer items-center gap-1.5 rounded-md ps-1 pe-1.5 py-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          holdsOpen
            ? cn("text-sidebar-foreground", SIDEBAR_HOLDS_OPEN_CLASS_NAME)
            : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover",
        )}
      >
        <ChevronRightIcon
          aria-hidden
          className={cn("size-3.5 shrink-0", expanded && "rotate-90")}
        />
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{props.label}</span>
        {count === null ? null : (
          <span className={cn("text-xs tabular-nums", props.badgeClassName)}>{count}</span>
        )}
        {expanded || !props.closedTag ? null : (
          <span className="ms-auto me-1 flex">{props.closedTag}</span>
        )}
      </button>
      {expanded ? (
        <ul>
          <SessionSectionRows
            parentKey={sectionKey}
            items={items}
            drawsOwnLine={props.drawsOwnLine}
            revealKey={revealKey}
            itemKey={props.itemKey}
            renderItem={props.renderItem}
          />
          {settledItems.length > 0 ? (
            <li className={SECTION_ITEM_CLASS}>
              <SidebarSectionLine />
              <button
                type="button"
                data-sidebar-row={settledKey}
                data-sidebar-parent={sectionKey}
                aria-expanded={settledOpen}
                aria-current={settledHoldsOpen ? "true" : undefined}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={props.onToggleSettled}
                className={cn(
                  SIDEBAR_CHILD_ROW_CLASS_NAME,
                  settledHoldsOpen
                    ? SIDEBAR_HOLDS_OPEN_CLASS_NAME
                    : "text-sidebar-muted-foreground",
                )}
              >
                <ChevronRightIcon
                  aria-hidden
                  className={cn("absolute start-0.5 top-1.75 size-3.5", settledOpen && "rotate-90")}
                />
                <T>
                  Settled <Var>{settledItems.length}</Var>
                </T>
              </button>
            </li>
          ) : null}
          {settledOpen ? (
            <li className="relative -ms-px">
              <SidebarSectionLine />
              <ul className="ms-2.75">
                <SessionSectionRows
                  parentKey={settledKey}
                  items={settledItems}
                  drawsOwnLine={props.drawsOwnLine}
                  revealKey={revealKey}
                  itemKey={props.itemKey}
                  renderItem={props.renderItem}
                />
              </ul>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function SidebarSessionChildren(props: SidebarSessionChildrenProps) {
  const messages = useMessages();
  const { openSideChatMenu } = useSideChatMenu();
  useSidebarSessionFamily(props.familyMounted ? null : props.sessionKey);
  const gt = useGT();
  const session = parseScopedThreadKey(props.sessionKey);
  const canOperatePreview = useEnvironmentScope(
    session?.environmentId ?? null,
    AuthPreviewOperateScope,
  );
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });

  const ownerTitles = new Map(
    props.threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread.title,
    ]),
  );
  const ownerTitle = (ownerKey: string) =>
    ownerKey === props.sessionKey ? null : (ownerTitles.get(ownerKey) ?? null);
  // Shows the chat first, so a browser or server opens where the user can see it.
  const show = (event: MouseEvent, ref: ScopedThreadRef) => {
    if (props.activeChildKey !== scopedThreadKey(ref)) props.onNavigate(event, ref);
  };
  const canOperatePreviewIn = (environmentId: EnvironmentId) =>
    environmentId === session?.environmentId
      ? canOperatePreview
      : readEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const openBrowserTab = (event: MouseEvent, tab: SessionBrowserTab) => {
    const owner = parseScopedThreadKey(tab.ownerKey);
    if (!owner) return;
    // A side chat's tab floats over the chat whose panel hosts it, or else over its own chat.
    const host = tab.ownerKey === props.sessionKey ? owner : rightPanelHostRef(owner);
    const shown = showPreviewTab(host, owner, tab.tabId, {
      canFloat: canOperatePreviewIn(owner.environmentId) && !tab.idle,
    });
    show(event, shown);
  };
  const openServer = async (event: MouseEvent, entry: SessionServer) => {
    if (!session) return;
    // localhost means the server's own machine, so another environment's server opens there.
    const ref =
      entry.environmentId === session.environmentId
        ? session
        : scopeThreadRef(entry.environmentId, entry.ownerThreadId);
    show(event, ref);
    const result = await openDiscoveredPort({ threadRef: ref, port: entry.server, openPreview });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open preview`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
            gt`An error occurred.`,
        }),
      );
    }
  };

  const threadRow = (thread: EnvironmentThreadShell, groupKey: string) => (
    <SessionThreadRow
      thread={thread}
      groupKey={groupKey}
      active={props.activeChildKey === threadRowKey(thread)}
      provider={
        props.providerEntries.get(thread.environmentId)?.get(thread.providerInstanceId) ?? null
      }
      onNavigate={props.onNavigate}
      onContextMenu={thread.lineage.sideChat ? openSideChatMenu : undefined}
    />
  );
  const sectionProps = (id: string) => ({
    sessionKey: props.sessionKey,
    sectionKey: `${props.sessionKey}:group:${id}`,
    expanded: props.isGroupOpen(id),
    onToggle: () => props.onToggleGroup(id),
    settledOpen: props.isGroupOpen(id + SETTLED_SUFFIX),
    onToggleSettled: () => props.onToggleGroup(id + SETTLED_SUFFIX),
  });
  const { sideChats, subagents } = groupSessionThreads(props.threads);
  const { done, total } = props.todoProgress ?? { done: 0, total: 0 };
  return (
    <div className="ms-2.75 mb-px min-w-0 border-s border-sidebar-border text-sm leading-4.5 text-sidebar-foreground">
      <ul>
        {session ? (
          <SessionUpdates
            sessionKey={props.sessionKey}
            session={session}
            sectionProps={sectionProps("updates")}
          />
        ) : null}
        {props.sectionThreadCount > 0 ? (
          <LabelledSections
            sessionKey={props.sessionKey}
            revealKey={props.sectionRevealKey}
            sectionProps={sectionProps}
          />
        ) : null}
        <SessionSection
          {...sectionProps("side-chats")}
          icon={MessageSquareIcon}
          label={gt`Side chats`}
          items={sideChats.open}
          settledItems={sideChats.settled}
          revealKey={props.activeChildKey}
          itemKey={threadRowKey}
          renderItem={threadRow}
        />
        <SessionSection
          {...sectionProps("subagents")}
          icon={BotIcon}
          label={gt`Subagents`}
          items={subagents.open}
          settledItems={subagents.settled}
          revealKey={props.activeChildKey}
          itemKey={threadRowKey}
          renderItem={threadRow}
        />
        <SessionSection
          {...sectionProps("browser")}
          icon={GlobeIcon}
          label={gt`Browser`}
          items={props.browserTabs}
          itemKey={(tab) => `${tab.ownerKey}:${tab.tabId}`}
          renderItem={(tab, groupKey) => (
            <SessionItemRow
              rowKey={`${groupKey}:${tab.ownerKey}:${tab.tabId}`}
              groupKey={groupKey}
              title={tab.title ?? gt`Browser`}
              status={
                tab.agent || ownerTitle(tab.ownerKey) !== null ? (
                  <RowState
                    icon={tab.agent ? BotIcon : MessageSquareIcon}
                    label={[
                      tab.agent
                        ? gt({ context: "an agent controls this browser tab" })`Agent`
                        : null,
                      ownerTitle(tab.ownerKey),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                ) : null
              }
              onClick={(event) => openBrowserTab(event, tab)}
            />
          )}
        />
        <SessionSection
          {...sectionProps("servers")}
          icon={ServerIcon}
          label={gt({ context: "thread details section: running dev servers" })`Servers`}
          items={props.servers}
          itemKey={({ environmentId, server }) => `${environmentId}:${server.pid}:${server.port}`}
          renderItem={(entry, groupKey) => {
            const { server } = entry;
            const name = server.processName ?? gt({ context: "a running dev server" })`Server`;
            const ownerKey = scopedThreadKey(
              scopeThreadRef(entry.environmentId, entry.ownerThreadId),
            );
            return (
              <SessionServerRow
                environmentId={entry.environmentId}
                rowKey={`${groupKey}:${entry.environmentId}:${server.pid}:${server.port}`}
                groupKey={groupKey}
                title={gt({
                  context: "a dev server's name and address",
                })`${{ name }} · localhost:${{ port: server.port }}`}
                status={
                  <RowState
                    icon={server.terminal === null ? BotIcon : TerminalIcon}
                    label={[
                      server.terminal === null
                        ? gt({ context: "who started a dev server" })`Agent`
                        : gt({ context: "who started a dev server" })`Terminal`,
                      ownerTitle(ownerKey),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                }
                onClick={(event) => void openServer(event, entry)}
              />
            );
          }}
        />
        <SessionSection
          {...sectionProps(TODO_GROUP)}
          icon={ListTodoIcon}
          label={gt`To-do`}
          items={props.taskSteps}
          hasUnreadItems={total > 0}
          badge={`${done}/${total}`}
          badgeClassName={done === total ? "text-success-foreground" : undefined}
          itemKey={(step) => step.id}
          renderItem={(step, groupKey) => (
            <SessionItemRow
              rowKey={`${groupKey}:${step.id}`}
              groupKey={groupKey}
              icon={
                <SharedTooltipTrigger
                  render={TASK_STEP_PLACE}
                  label={messages(TASK_STEP_STATUS_LABEL[step.status])}
                >
                  {TASK_STEP_ICON[step.status]}
                  <span className="sr-only">{messages(TASK_STEP_STATUS_LABEL[step.status])}</span>
                </SharedTooltipTrigger>
              }
              title={step.text}
              status={null}
            />
          )}
        />
        <SessionSection
          {...sectionProps("automations")}
          icon={CalendarClockIcon}
          label={gt`Scheduled tasks`}
          items={props.tasks}
          itemKey={({ environmentId, task }) => `${environmentId}:${task.id}`}
          renderItem={(entry, groupKey) => <SessionTaskRow {...entry} groupKey={groupKey} />}
        />
      </ul>
    </div>
  );
}
