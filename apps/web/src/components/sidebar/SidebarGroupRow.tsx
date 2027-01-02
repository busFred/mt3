import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { part, plural, useGT } from "gt-react";
import { ChevronRightIcon, FoldersIcon, LayersIcon } from "lucide-react";
import type { KeyboardEvent } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { ProjectFavicon, ThreadGroupIcon } from "../ProjectFavicon";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { resolveSidebarRowAccessibility } from "../Sidebar.logic";
import { ThreadHoverCard, ThreadHoverCardTrigger } from "../ThreadHoverCard";
import type { NeedsYouEntry } from "./needsYou.logic";
import { SESSION_ROW_START } from "./sessionRowStart";
import { SidebarRowTitle, type SidebarStatusDot } from "./SidebarStatusDot";
import {
  RelativeTimeLabel,
  SESSION_ROW_LINES_CLASS_NAME,
  SESSION_ROW_SECOND_LINE_CLASS_NAME,
  SIDEBAR_ROW_CLASS_NAME,
  SidebarRowTime,
} from "./SidebarThreadRow";
import { useAnyLongWait } from "./useLongWait";
import { useSessionsDot } from "./useSessionsDot";

/** What the row of a group with a place of its own shows beside the group itself. */
export interface GroupRowDetails {
  /** Each project of its sessions once, in their order. */
  readonly projects: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly project: EnvironmentProject;
    readonly iconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  }>;
  readonly waiting: ReadonlyArray<NeedsYouEntry>;
  readonly sectionDot: SidebarStatusDot | null;
  /** Moves a pinned group one place up or down. With `preview`, says only whether it can. */
  readonly movePin: ((id: string, step: -1 | 1, preview?: boolean) => boolean) | undefined;
}

const noop = () => {};
/** The browser asks before it scrolls only if such a listener was there as the finger came down. */
const listenForTouchMoves = (row: HTMLElement | null) => {
  row?.addEventListener("touchmove", noop, { passive: false });
  return () => row?.removeEventListener("touchmove", noop);
};

/** A thread group as a row like a session's: a pinned one, or one in the section Groups. */
export function SidebarGroupRow(props: {
  id: string;
  group: ThreadGroup;
  members: readonly EnvironmentThreadShell[];
  collapsed: boolean;
  /** Collapsed, with the open session inside. */
  holdsOpen: boolean;
  details: GroupRowDetails;
  pullRequestCount: number;
  statusLabel: string | null;
  hintDisabled: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  const { group, members, collapsed, pullRequestCount } = props;
  const { projects, waiting, sectionDot, movePin } = props.details;
  const waitsLong = useAnyLongWait(
    waiting.map(({ since, thread }) => ({ since, tags: thread.source.tags })),
  );
  const dot = useSessionsDot(members, sectionDot);
  const lastActivity = members
    .flatMap((thread) => resolveThreadActivityTimestamp(thread) ?? [])
    .reduce<string | null>(
      (last, time) => (last === null || Date.parse(time) > Date.parse(last) ? time : last),
      null,
    );
  const sessionsLabel = gt`${plural(
    { count: members.length },
    {
      one: part`${{ count: members.length }} session`,
      other: part`${{ count: members.length }} sessions`,
    },
  )}`;
  const pullRequestLabel =
    pullRequestCount > 0 ? gt`Pull requests: ${{ count: pullRequestCount }}` : null;
  const onKeyDown = (event: KeyboardEvent) => {
    if (!movePin || !event.altKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    movePin(props.id, event.key === "ArrowUp" ? -1 : 1);
  };
  return (
    <ThreadHoverCardTrigger
      disabled={props.hintDisabled}
      card={
        <ThreadHoverCard title={group.name}>
          {props.statusLabel ? <div className="font-medium">{props.statusLabel}</div> : null}
          <div>{sessionsLabel}</div>
          {projects.map(({ key, name, project, iconFallbacks }) => (
            <div key={key} className="flex min-w-0 items-center gap-2">
              <ProjectFavicon
                project={project}
                fallbackProjects={iconFallbacks ?? []}
                className="size-3 shrink-0"
              />
              <div className="min-w-0 truncate text-foreground/75" dir={textDirection(name)}>
                {name}
              </div>
            </div>
          ))}
          {pullRequestLabel ? <div>{pullRequestLabel}</div> : null}
        </ThreadHoverCard>
      }
      render={
        <button
          ref={movePin ? listenForTouchMoves : undefined}
          type="button"
          data-sidebar-row={props.id}
          aria-expanded={!collapsed}
          aria-current={props.holdsOpen ? "true" : undefined}
          aria-label={
            resolveSidebarRowAccessibility({
              title: group.name,
              statusLabel: props.statusLabel,
              projectDisplayName: sessionsLabel,
              details: [...projects.map(({ name }) => name), pullRequestLabel],
              isActive: false,
            }).label
          }
          aria-keyshortcuts={movePin ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
          onClick={props.onToggle}
          onKeyDown={onKeyDown}
          className={cn(
            SIDEBAR_ROW_CLASS_NAME,
            "block text-sidebar-foreground focus-visible:z-1",
            !props.holdsOpen && "hover:bg-sidebar-row-hover",
            // A dragged session goes into the group.
            "data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-2 data-thread-move-over:ring-inset data-thread-move-over:ring-primary",
          )}
        />
      }
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 start-0 flex items-start justify-end pt-1.75 text-secondary-label",
          SESSION_ROW_START.root.arrow,
        )}
      >
        <ChevronRightIcon
          className={cn("size-3.5 shrink-0 transition-transform", !collapsed && "rotate-90")}
        />
      </span>
      <span className={cn(SESSION_ROW_LINES_CLASS_NAME, "pb-1.75", SESSION_ROW_START.root.title)}>
        <span className="flex min-w-0 items-start gap-1.5">
          {group.icon ? (
            <ThreadGroupIcon icon={group.icon} className="mt-px size-4 shrink-0" />
          ) : (
            <LayersIcon aria-hidden className="mt-px size-4 shrink-0" />
          )}
          <SidebarRowTitle end={null}>
            <span
              className="block text-start text-sm leading-4.5 font-medium whitespace-normal"
              dir={textDirection(group.name)}
            >
              {group.name}
            </span>
          </SidebarRowTitle>
        </span>
        <span className={SESSION_ROW_SECOND_LINE_CLASS_NAME}>
          {/* What does not fit wraps out of sight. The hint has it. */}
          <span className="flex h-4 min-w-0 flex-1 flex-wrap items-center gap-x-1.75 overflow-hidden">
            {projects.length > 1 ? (
              <span
                data-group-projects=""
                className="flex h-4 shrink-0 items-center gap-1 tabular-nums"
              >
                <FoldersIcon aria-hidden className="size-3.5" />
                {projects.length}
              </span>
            ) : (
              projects.map(({ key, project, iconFallbacks }) => (
                <ProjectFavicon
                  key={key}
                  project={project}
                  fallbackProjects={iconFallbacks ?? []}
                  className="size-3.5 shrink-0"
                />
              ))
            )}
            <span className="leading-4 whitespace-nowrap tabular-nums">{sessionsLabel}</span>
            {pullRequestCount > 0 ? (
              <span className="flex h-4 shrink-0 items-center gap-0.5 tabular-nums">
                <PullRequestGlyph.pullRequest className="size-3" />
                {pullRequestCount}
              </span>
            ) : null}
          </span>
          <SidebarRowTime dot={waitsLong ? "long-wait" : dot}>
            <RelativeTimeLabel timestamp={lastActivity} />
          </SidebarRowTime>
        </span>
      </span>
    </ThreadHoverCardTrigger>
  );
}
