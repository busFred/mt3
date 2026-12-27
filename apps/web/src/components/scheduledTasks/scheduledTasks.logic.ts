import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { reportedScheduledRunStatus, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { formatTimeOfDay, formatUpcomingTimestamp } from "../../timestampFormat";
import { weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
import type { SidebarStatusDot } from "../sidebar/SidebarStatusDot";

/** A task as a list over several machines keeps it. */
export interface MachineTask {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}

/**
 * The one session a task belongs to: the one it sends into, or else the one whose agent made it. A
 * session it once started is only a result, so a task never stands under two sessions.
 */
export function taskSession({ environmentId, task }: MachineTask): ScopedThreadRef | null {
  if (task.threadId !== null) return scopeThreadRef(environmentId, task.threadId);
  const maker = task.createdFrom;
  return maker === undefined
    ? null
    : scopeThreadRef(maker.environmentId ?? environmentId, maker.threadId);
}

/** What the tab with every task shows. */
export interface ScheduledTasksSearch {
  readonly q?: string | undefined;
  readonly show?: TaskGroup | undefined;
  /** In a workspace's window also the tasks of the projects it does not hold. */
  readonly allProjects?: boolean | undefined;
}

export type TaskGroup = "active" | "failed" | "paused";

/** Every task counts once. A paused one stays paused whatever its last run came to. */
export function taskGroup(task: ScheduledTask): TaskGroup {
  if (isPaused(task)) return "paused";
  return reportedScheduledRunStatus(task) === "failed" ? "failed" : "active";
}

const isPaused = (task: ScheduledTask) => !task.enabled || task.blockedByPolicy !== undefined;

/** Next run first; then what has no time of its own, such as a webhook; what is held back last. */
export function compareTaskRows(left: ScheduledTask, right: ScheduledTask): number {
  const nextRun = (task: ScheduledTask) =>
    task.nextRunAt === null ? Number.POSITIVE_INFINITY : Date.parse(task.nextRunAt);
  const [a, b] = [nextRun(left), nextRun(right)];
  return (
    Number(isPaused(left)) - Number(isPaused(right)) ||
    (a === b ? 0 : a - b) ||
    left.title.localeCompare(right.title) ||
    left.id.localeCompare(right.id)
  );
}

function nextRunLabel(
  nextRunAt: string,
  nowMs: number,
  timestampFormat: TimestampFormat,
  resolve: MessageResolver,
): string {
  const next = new Date(nextRunAt);
  const minutes = Math.ceil((next.getTime() - nowMs) / 60_000);
  if (minutes <= 0) return resolve(msg({ context: "a scheduled task's next run" })`now`);
  if (minutes < 60) return resolve(msg`in ${{ minutes }} min`);
  const now = new Date(nowMs);
  const aWeekOn = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  // Within a week a weekday names one day only.
  return next.toDateString() !== now.toDateString() && next < aWeekOn
    ? `${weekdayShortLabel(next.getDay())} ${formatTimeOfDay(`${next.getHours()}:${String(next.getMinutes()).padStart(2, "0")}`, timestampFormat)}`
    : formatUpcomingTimestamp(nextRunAt, timestampFormat, nowMs, undefined, resolve);
}

export interface TaskRowState {
  readonly dot: SidebarStatusDot | null;
  readonly label: string;
  readonly paused: boolean;
}

/** What a task's row says at its end. A failed run is shown until the next one starts. */
export function taskRowState(
  task: ScheduledTask,
  nowMs: number,
  timestampFormat: TimestampFormat,
  resolve: MessageResolver = mSource,
): TaskRowState {
  if (isPaused(task)) {
    return {
      dot: null,
      paused: true,
      label:
        task.blockedByPolicy === undefined
          ? resolve(msg({ context: "automation state" })`paused`)
          : resolve(msg({ context: "automation state" })`not allowed`),
    };
  }
  const status = reportedScheduledRunStatus(task);
  if (status === "running") {
    return {
      dot: "working",
      paused: false,
      label: resolve(msg({ context: "automation state" })`running`),
    };
  }
  if (status === "queued") {
    return {
      dot: "waiting",
      paused: false,
      label: resolve(msg({ context: "automation state" })`queued`),
    };
  }
  if (status === "failed") {
    const ago = task.lastRunAt ? formatRelativeTimeLabel(task.lastRunAt, resolve, nowMs) : "";
    return { dot: "failed", paused: false, label: resolve(msg`failed ${{ ago }}`).trim() };
  }
  return {
    dot: status === "succeeded" ? "unread" : null,
    paused: false,
    label:
      task.nextRunAt !== null
        ? nextRunLabel(task.nextRunAt, nowMs, timestampFormat, resolve)
        : task.schedule.type === "webhook"
          ? resolve(msg({ context: "when a scheduled task runs" })`on webhook`)
          : resolve(msg({ context: "when a scheduled task runs" })`no next run`),
  };
}
