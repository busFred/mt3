import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { use, type ReactNode } from "react";

import { textDirection } from "~/textDirection";
import { formatDayAwareTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import type { AgentTurnsRow } from "./agentTurnFolds";
import { markdownPlainText } from "./timelineMinimapItems";
import { TimelineRowCtx } from "./timelineRowContext";

/** Turns folded into one gray box: those only agents started, or those a usage limit refused. */
export function AgentTurnsTimelineRow({ row }: { readonly row: AgentTurnsRow }) {
  const ctx = use(TimelineRowCtx);
  const Chevron = row.expanded ? ChevronDownIcon : ChevronRightIcon;
  const time = (at: string) => formatDayAwareTimestamp(at, ctx.timestampFormat);
  const start = time(row.createdAt);
  const end = time(row.endedAt);
  const range = (
    <span className="ms-auto shrink-0 text-sidebar-muted-foreground text-xs tabular-nums">
      {start === end ? start : `${start} – ${end}`}
    </span>
  );
  return (
    <button
      type="button"
      aria-expanded={row.expanded}
      data-scroll-anchor-ignore
      onClick={() => ctx.onToggleAgentTurns(row)}
      className="tool-row-ground flex w-full cursor-pointer items-center gap-2 border border-border px-2 py-1.5 text-start text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <Chevron aria-hidden className="size-4 shrink-0 text-sidebar-muted-foreground" />
      {row.limit ? (
        <LimitSummary count={row.count} resetAt={row.limit.resetAt}>
          {range}
        </LimitSummary>
      ) : (
        <>
          <AgentsSummary row={row} />
          {range}
        </>
      )}
    </button>
  );
}

function AgentsSummary({ row }: { readonly row: AgentTurnsRow }) {
  const gt = useGT();
  const summary = markdownPlainText(row.lastText);
  return (
    <>
      <MessagesSquareIcon aria-hidden className="size-4 shrink-0 text-sidebar-muted-foreground" />
      <span className="shrink-0 font-semibold text-sidebar-muted-foreground">
        <T context="a box around the turns that only agents started">Agents at work</T>
      </span>
      <span className="shrink-0 text-sidebar-muted-foreground tabular-nums">
        {gt`${plural({ count: row.count }, { "=1": "1 message", other: part`${{ count: row.count }} messages` })}`}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-sidebar-muted-foreground"
        dir={textDirection(summary)}
      >
        {row.expanded ? null : summary}
      </span>
    </>
  );
}

/** Breaks between its parts in a narrow column, so that nothing is cut off. */
function LimitSummary({
  count,
  resetAt,
  children,
}: {
  readonly count: number;
  readonly resetAt: string | null;
  readonly children: ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const time =
    resetAt && formatUpcomingTimestamp(resetAt, ctx.timestampFormat, undefined, undefined, m);
  return (
    <>
      <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-warning" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-warning-foreground tabular-nums">
        <span className="font-medium">{gt`Usage limit reached · ${{ count }} turns`}</span>
        {time ? <span>{gt`Retry after ${{ time }}`}</span> : null}
        {children}
      </span>
    </>
  );
}
