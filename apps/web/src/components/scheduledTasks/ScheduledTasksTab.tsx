import { useAtomValue } from "@effect/atom-react";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, Var } from "gt-react";
import { CalendarClockIcon, ChevronDownIcon, PauseIcon, PlusIcon } from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { attachSidebarTree } from "../../lib/sidebarTree";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useProjects } from "../../state/entities";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import {
  scheduledTaskCreatePermissionsAtom,
  scheduledTasksListAtom,
} from "../../state/scheduledTasks";
import { textDirection } from "../../textDirection";
import { useWorkspace } from "../../workspaces/data";
import { workspaceMembership } from "../../workspaces/members";
import { useWorkspaceWindow } from "../../workspaces/windows";
import { PageEmptyState } from "../PageEmptyState";
import { type PageSearch, PageFrame } from "../pageTab";
import { ProjectFavicon } from "../ProjectFavicon";
import { PullRequestSearchInput } from "../pullRequest/PullRequestListFilters";
import { ScheduledTaskThreadLink } from "../settings/ScheduledTasksSettings";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";
import { SIDEBAR_BAND_TINT_CLASS_NAME } from "../sidebar/SidebarSectionLine";
import { SidebarDot } from "../sidebar/SidebarStatusDot";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  compareTaskRows,
  type MachineTask,
  type ScheduledTasksSearch,
  taskGroup,
  type TaskGroup,
  taskRowState,
  taskSession,
} from "./scheduledTasks.logic";
import { openTaskEditor } from "./taskEditor";
import { useTaskMenu } from "./useTaskMenu";
import { dateTimeFormatOf } from "../../timestampFormat";

const FOLDED_KEY = "t3code:scheduled-tasks:folded";
const Folded = Schema.Array(Schema.String);
const NOTHING_FOLDED: typeof Folded.Type = [];

const UNKNOWN_PROJECT = "unknown-project";
const NO_PROJECT = "no-project";

/** Task, When, Session and Next run; a narrow tab drops Session, then When. */
const COLUMNS_CLASS_NAME =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 ps-8 pe-3 @xl/tasks:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_10rem] @3xl/tasks:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_10rem]";
const WHEN_CLASS_NAME = "hidden @xl/tasks:block";
const SESSION_CLASS_NAME = "hidden @3xl/tasks:block";

interface ProjectTasks {
  readonly key: string;
  /** Null for tasks whose project is not known here. */
  readonly group: SidebarProjectSnapshot | null;
  readonly tasks: ReadonlyArray<MachineTask>;
}

type ProjectPlace = {
  readonly environmentId: EnvironmentId;
  readonly id: ProjectId;
  readonly archivedAt?: string | null | undefined;
};

/** Machines a task can be made on, this computer first. */
function useTaskMachines(connectedIds: ReadonlyArray<EnvironmentId>) {
  const primaryId = usePrimaryEnvironmentId();
  const permissions = useAtomValue(
    scheduledTaskCreatePermissionsAtom(environmentIdsKey(connectedIds)),
  );
  return connectedIds
    .filter((_id, index) => permissions[index])
    .toSorted((left, right) => Number(right === primaryId) - Number(left === primaryId));
}

const firstPlace = (
  machines: ReadonlyArray<EnvironmentId>,
  projects: ReadonlyArray<ProjectPlace>,
): ProjectPlace | undefined =>
  machines.flatMap((id) =>
    projects.filter((project) => project.environmentId === id && project.archivedAt == null),
  )[0];

/** Every scheduled task of the connected machines, by project. */
export function ScheduledTasksTab({ search, setSearch }: PageSearch<ScheduledTasksSearch>) {
  const gt = useGT();
  const { environments, isReady } = useEnvironments();
  const connectedIds = environments
    .filter(({ connection }) => connection.phase === "connected")
    .map(({ environmentId }) => environmentId);
  const away = environments.filter(
    ({ entry, connection }) =>
      entry.enabled !== false &&
      connection.phase !== "connected" &&
      connection.phase !== "connecting" &&
      connection.phase !== "available",
  );
  const labels = new Map(environments.map(({ environmentId, label }) => [environmentId, label]));
  const results = useAtomValue(scheduledTasksListAtom(environmentIdsKey(connectedIds)));
  const lists = connectedIds.map((environmentId, index) => {
    const result = results[index]!;
    return { environmentId, result, data: AsyncResult.getOrElse(result, () => null) };
  });
  const timeZones = new Map(
    lists.map(({ environmentId, data }) => [environmentId, data?.timeZone] as const),
  );
  const failed = lists.filter(({ result, data }) => data === null && result._tag === "Failure");
  const loading =
    !isReady || lists.some(({ result, data }) => data === null && result._tag !== "Failure");

  const projects = useProjects();
  const groups = useSidebarProjectGroups();
  const workspace = useWorkspace(useWorkspaceWindow());
  const own = workspace === null ? null : workspaceMembership(workspace, projects).has;
  const scope = own !== null && search.allProjects !== true ? own : null;
  const inScope = lists.flatMap(({ environmentId, data }) =>
    (data?.tasks ?? [])
      .filter((task) => scope === null || scope({ environmentId, id: task.projectId }))
      .map((task): MachineTask => ({ environmentId, task })),
  );
  const count = (kind: TaskGroup) => inScope.filter(({ task }) => taskGroup(task) === kind).length;

  const groupByProject = new Map(
    groups.flatMap((group) =>
      group.memberProjects.map((project) => [`${project.environmentId}:${project.id}`, group]),
    ),
  );
  const query = (search.q ?? "").trim().toLowerCase();
  const tasksByGroup = new Map<SidebarProjectSnapshot | null, MachineTask[]>();
  for (const entry of inScope) {
    const { environmentId, task } = entry;
    if (search.show !== undefined && taskGroup(task) !== search.show) continue;
    const group = groupByProject.get(`${environmentId}:${task.projectId}`) ?? null;
    const names = [task.title, group?.displayName, labels.get(environmentId)];
    if (query && !names.some((name) => name?.toLowerCase().includes(query))) continue;
    const tasks = tasksByGroup.get(group);
    if (tasks) tasks.push(entry);
    else tasksByGroup.set(group, [entry]);
  }
  const place = (group: SidebarProjectSnapshot | null) => {
    if (group === null) return 2;
    if (group.isScratch) return 3;
    return own === null || group.memberProjects.some(own) ? 0 : 1;
  };
  const shown = [...groups, null]
    .flatMap((group): ProjectTasks[] => {
      const tasks = tasksByGroup.get(group);
      if (tasks === undefined) return [];
      return [
        {
          key: group === null ? UNKNOWN_PROJECT : group.isScratch ? NO_PROJECT : group.projectKey,
          group,
          tasks: tasks.toSorted((left, right) => compareTaskRows(left.task, right.task)),
        },
      ];
    })
    .toSorted((left, right) => place(left.group) - place(right.group));

  const [folded, setFolded] = useLocalStorage(FOLDED_KEY, NOTHING_FOLDED, Folded);
  const machines = useTaskMachines(connectedIds);
  const newTask = (from: ReadonlyArray<ProjectPlace>) => {
    const project = firstPlace(machines, from);
    const environmentId = project?.environmentId ?? machines[0];
    if (environmentId === undefined) return;
    openTaskEditor({ environmentId, task: null, projectId: project?.id });
  };
  const filters = [
    {
      value: "all",
      label: gt({ context: "filter of the scheduled tasks" })`All`,
      count: inScope.length,
    },
    {
      value: "active",
      label: gt({ context: "filter of the scheduled tasks" })`Active`,
      count: count("active"),
    },
    {
      value: "failed",
      label: gt({ context: "filter of the scheduled tasks" })`Failed`,
      count: count("failed"),
    },
    {
      value: "paused",
      label: gt({ context: "filter of the scheduled tasks" })`Paused`,
      count: count("paused"),
    },
  ] as const;

  return (
    <PageFrame>
      <div className="@container/tasks flex min-h-0 flex-1 flex-col bg-background">
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-1.5">
          <h1 className="text-sm font-semibold">
            <T>Scheduled tasks</T>
          </h1>
          <ToggleGroup
            aria-label={gt`Show tasks`}
            variant="outline"
            value={[search.show ?? "all"]}
            onValueChange={([value]) => {
              if (value === undefined) return;
              const show = value === "all" ? undefined : (value as TaskGroup);
              setSearch((current) => ({ ...current, show }));
            }}
          >
            {filters.map((filter) => (
              <Toggle key={filter.value} value={filter.value}>
                {filter.label}
                <span className="text-xs text-muted-foreground tabular-nums">{filter.count}</span>
              </Toggle>
            ))}
          </ToggleGroup>
          {own === null ? null : (
            <Toggle
              variant="outline"
              pressed={search.allProjects === true}
              onPressedChange={(allProjects) =>
                setSearch((current) => ({ ...current, allProjects }))
              }
            >
              <T>All projects</T>
            </Toggle>
          )}
          <div className="flex min-w-72 flex-1 items-center justify-end gap-3">
            <div className="flex min-w-0 flex-1 @3xl/tasks:max-w-56">
              <PullRequestSearchInput
                value={search.q ?? ""}
                label={gt`Search tasks`}
                placeholder={gt`Search tasks`}
                onChange={(q) => setSearch((current) => ({ ...current, q }))}
                onSubmit={() => undefined}
              />
            </div>
            <Button
              variant="outline"
              disabled={machines.length === 0}
              onClick={() => newTask(own === null ? [] : projects.filter(own))}
            >
              <PlusIcon aria-hidden />
              <T>New task</T>
            </Button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {away.length === 0 ? null : (
            <p dir="auto" className="border-b border-border px-3 py-1.5 text-xs wrap-anywhere">
              {away.length === 1
                ? gt`${{ machine: away[0]!.label }} is not connected, so its tasks are not here.`
                : gt`Not connected, so their tasks are not here: ${{
                    machines: away.map(({ label }) => label).join(", "),
                  }}`}
            </p>
          )}
          {failed.map(({ environmentId }) => (
            <p key={environmentId} className="border-b border-border px-3 py-1.5 text-xs">
              <T>
                Could not load the tasks on{" "}
                <Var>
                  <span dir="auto">{labels.get(environmentId) ?? environmentId}</span>
                </Var>
              </T>
            </p>
          ))}
          {shown.length > 0 ? (
            <>
              <div
                aria-hidden
                className={cn(COLUMNS_CLASS_NAME, "h-7 border-b border-border text-xs")}
              >
                <span>
                  <T context="column of the scheduled tasks">Task</T>
                </span>
                <span className={WHEN_CLASS_NAME}>
                  <T context="column of the scheduled tasks">When</T>
                </span>
                <span className={SESSION_CLASS_NAME}>
                  <T context="column of the scheduled tasks">Session</T>
                </span>
                <span className="text-end">
                  <T context="column of the scheduled tasks">Next run</T>
                </span>
              </div>
              <ul ref={attachSidebarTree} aria-label={gt`Scheduled tasks`}>
                {shown.map(({ key, group, tasks }) => (
                  <ProjectSection
                    key={key}
                    rowKey={`tasks:${key}`}
                    group={group}
                    tasks={tasks}
                    labels={labels}
                    timeZones={timeZones}
                    open={!folded.includes(key)}
                    onToggle={() =>
                      setFolded((keys) =>
                        keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key],
                      )
                    }
                    onNewTask={
                      group === null ||
                      group.isScratch ||
                      firstPlace(machines, group.memberProjects) === undefined
                        ? null
                        : () => newTask(group.memberProjects)
                    }
                  />
                ))}
              </ul>
            </>
          ) : loading ? (
            <p role="status" className="px-3 py-2.5 text-sm text-muted-foreground">
              <T>Loading…</T>
            </p>
          ) : inScope.length > 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted-foreground">
              <T>No task matches this.</T>
            </p>
          ) : failed.length > 0 ? null : (
            <div className="px-3 py-12">
              <PageEmptyState
                icon={<CalendarClockIcon />}
                title={
                  connectedIds.length === 0
                    ? gt`Not connected to a machine`
                    : scope === null
                      ? gt`No scheduled tasks yet`
                      : gt`No scheduled tasks in these projects`
                }
                description={
                  connectedIds.length === 0
                    ? gt`Connect one to see its tasks.`
                    : gt`A task sends a prompt at a set time, again and again, or when a web address is called.`
                }
              />
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
}

function ProjectSection({
  rowKey,
  group,
  tasks,
  labels,
  timeZones,
  open,
  onToggle,
  onNewTask,
}: {
  readonly rowKey: string;
  readonly group: SidebarProjectSnapshot | null;
  readonly tasks: ReadonlyArray<MachineTask>;
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  readonly timeZones: ReadonlyMap<EnvironmentId, string | undefined>;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onNewTask: (() => void) | null;
}) {
  const gt = useGT();
  const name = group === null ? gt`Unknown project` : group.displayName;
  const machines = new Set(
    (group === null ? tasks : group.memberProjects).map(({ environmentId }) => environmentId),
  );
  return (
    <li>
      <div
        className={cn(
          "relative flex h-7.25 items-center border-b border-border",
          SIDEBAR_BAND_TINT_CLASS_NAME,
        )}
      >
        <button
          type="button"
          data-sidebar-row={rowKey}
          aria-expanded={open}
          onClick={onToggle}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-2 pe-9 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3.5 shrink-0", !open && "-rotate-90 rtl:rotate-90")}
          />
          {group === null || group.isScratch ? null : (
            <ProjectFavicon
              project={group}
              fallbackProjects={groupIconFallbacks(group.memberProjects, group)}
              className="pointer-events-none size-4 shrink-0"
            />
          )}
          <span className="min-w-0 truncate text-sm font-semibold" dir={textDirection(name)}>
            {name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {tasks.length}
          </span>
        </button>
        {onNewTask === null ? null : (
          <SharedTooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowKey}
                size="icon-xs"
                variant="ghost-muted"
                className="absolute end-1.5"
                aria-label={gt`New task in ${{ project: name }}`}
                onClick={onNewTask}
              />
            }
            label={gt`New task in ${{ project: name }}`}
          >
            <PlusIcon aria-hidden />
          </SharedTooltipTrigger>
        )}
      </div>
      {open ? (
        <ul>
          {tasks.map((entry) => (
            <TaskRow
              key={`${entry.environmentId}:${entry.task.id}`}
              {...entry}
              parentKey={rowKey}
              machine={machines.size > 1 ? (labels.get(entry.environmentId) ?? null) : null}
              timeZone={timeZones.get(entry.environmentId)}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function TaskRow({
  environmentId,
  task,
  parentKey,
  machine,
  timeZone,
}: MachineTask & {
  readonly parentKey: string;
  /** Null while the project is on one machine only. */
  readonly machine: string | null;
  readonly timeZone: string | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const timestampFormat = useClientSettings(dateTimeFormatOf);
  const { edit, openMenu } = useTaskMenu(environmentId, task);
  const state = taskRowState(task, Date.parse(`${nowMinute}:00.000Z`), timestampFormat, messages);
  const when = scheduleLabel(task.schedule, timestampFormat, timeZone, task.nextRunAt, messages);
  const target = task.threadId ?? task.lastThreadId;
  // Where it sends, or else the last session it started, or else the one whose agent made it.
  const session =
    target == null ? taskSession({ environmentId, task }) : { environmentId, threadId: target };
  const problem =
    task.blockedByPolicy ??
    task.lastRunError ??
    (task.pausedWhileSettled === true ? gt`Paused while the thread is settled` : null);
  return (
    <li
      className={cn(
        COLUMNS_CLASS_NAME,
        "relative min-h-8 border-b border-border py-1 text-sm hover:bg-accent/60",
        // Muted text is as dark as other text at full contrast; this stays gray there too.
        state.paused && "*:opacity-60",
      )}
      onContextMenu={(event) => void openMenu(event)}
    >
      <SharedTooltipTrigger
        disabled={problem === null}
        label={problem}
        render={
          <button
            type="button"
            data-sidebar-row={`${parentKey}:${environmentId}:${task.id}`}
            data-sidebar-parent={parentKey}
            onClick={edit}
            className="min-w-0 cursor-pointer text-start outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {state.paused ? <PauseIcon aria-hidden className="size-3.5 shrink-0" /> : null}
          <span className="truncate font-medium" dir={textDirection(task.title)}>
            {task.title}
          </span>
          {machine === null ? null : (
            <span className="shrink-0 text-xs text-muted-foreground" dir="auto">
              {machine}
            </span>
          )}
        </span>
        <span className="block truncate text-xs text-muted-foreground @xl/tasks:hidden">
          {when}
        </span>
      </SharedTooltipTrigger>
      <span className={cn(WHEN_CLASS_NAME, "truncate")}>{when}</span>
      <span className={cn(SESSION_CLASS_NAME, "truncate")}>
        {session === null ? null : (
          <span className="relative">
            <ScheduledTaskThreadLink environmentId={environmentId} reference={session} />
          </span>
        )}
      </span>
      <span className="flex items-center justify-end gap-1.5 whitespace-nowrap tabular-nums">
        {state.dot ? <SidebarDot dot={state.dot} /> : null}
        {state.label}
        {state.dot === "unread" ? (
          <span className="sr-only">
            <T>The last run succeeded</T>
          </span>
        ) : null}
      </span>
    </li>
  );
}
