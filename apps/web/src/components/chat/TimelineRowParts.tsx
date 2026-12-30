import { useMessages } from "gt-react";
import { createContext, use, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import {
  type DateTimeFormat,
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatShortTimestamp,
} from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GroupedRows } from "./WorkLog";

export const MESSAGE_HEADING_LEVEL = 3;

/** How headings name the thread owner's messages. Unset, the reader is the owner: "You". */
export const OwnerMessageAuthorContext = createContext<string | undefined>(undefined);

export function MessageAuthorHeading({ children }: { children: string }) {
  return <h3 className="sr-only select-none">{children}</h3>;
}

/** True in the open work of a turn: its times stand in one column at the right. */
export const WorkTimeColumnCtx = createContext(false);

// Two digits for the hour, so every time of a format is as wide as its column.
const WIDEST_TIME = new Date(2000, 0, 1, 22, 0).toISOString();

/** The time of a line in the open work of a turn. The date stands in the heading only. */
export function WorkColumnTime({
  createdAt,
  timestampFormat,
}: {
  /** Null keeps the column free, for a message that is still being written. */
  createdAt: string | null;
  timestampFormat: DateTimeFormat;
}) {
  const m = useMessages();
  const grouped = use(GroupedRows);
  // The line box of the text beside it puts the small time on the baseline of the first line.
  const className = cn(
    "order-last shrink-0 whitespace-nowrap text-end text-sm leading-relaxed text-muted-foreground tabular-nums",
    // The list inside an opened group ends before its scroll bar.
    grouped ? "me-[calc(var(--spacing)-var(--app-scrollbar-width))]" : "me-1",
  );
  const time = (
    <span
      data-widest={formatShortTimestamp(WIDEST_TIME, timestampFormat.time)}
      className="inline-block text-xs leading-none before:invisible before:block before:h-0 before:overflow-hidden before:content-[attr(data-widest)]"
    >
      {createdAt === null ? null : formatShortTimestamp(createdAt, timestampFormat.time)}
    </span>
  );
  if (createdAt === null) return <span className={className}>{time}</span>;
  return (
    <SharedTooltipTrigger
      render={<span data-work-time className={className} />}
      label={formatChatTimestampTooltip(createdAt, timestampFormat, m)}
    >
      {time}
    </SharedTooltipTrigger>
  );
}

export function TimelineRowTimestamp({
  createdAt,
  timestampFormat,
  className,
  alwaysVisible = false,
}: {
  createdAt: string;
  timestampFormat: DateTimeFormat;
  className?: string;
  alwaysVisible?: boolean;
}) {
  const m = useMessages();
  if (use(WorkTimeColumnCtx)) {
    return <WorkColumnTime createdAt={createdAt} timestampFormat={timestampFormat} />;
  }
  return (
    <SharedTooltipTrigger
      holdPositionOnExit={!alwaysVisible}
      render={
        <span
          className={cn(
            "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-muted-foreground text-xs tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
            alwaysVisible && "pointer-events-auto static opacity-100",
            className,
          )}
        />
      }
      label={formatChatTimestampTooltip(createdAt, timestampFormat, m)}
    >
      {formatDayAwareTimestamp(createdAt, timestampFormat)}
    </SharedTooltipTrigger>
  );
}

export function ActivityShimmerOverlay({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className="live-activity-focus pointer-events-none absolute inset-y-0 select-none"
    >
      <span className="live-activity-focus-counter block">
        <span className={cn("live-activity-focus-aligned block text-foreground", className)}>
          {children}
        </span>
      </span>
    </span>
  );
}
