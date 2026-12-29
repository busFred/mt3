import { ChevronDownIcon, ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { use } from "react";

import { textDirection } from "~/textDirection";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import type { AgentTurnsRow } from "./agentTurnFolds";
import { markdownPlainText } from "./timelineMinimapItems";
import { TimelineRowCtx } from "./timelineRowContext";

/** Turns that only agents started, folded into one gray box. */
export function AgentTurnsTimelineRow({ row }: { readonly row: AgentTurnsRow }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const Chevron = row.expanded ? ChevronDownIcon : ChevronRightIcon;
  const time = (at: string) =>
    formatDayAwareTimestamp(at, ctx.timestampFormat, undefined, undefined, m);
  const start = time(row.createdAt);
  const end = time(row.endedAt);
  const summary = markdownPlainText(row.lastText);
  return (
    <button
      type="button"
      aria-expanded={row.expanded}
      data-scroll-anchor-ignore
      onClick={() => ctx.onToggleAgentTurns(row)}
      className="sidebar-divider-ground flex w-full cursor-pointer items-center gap-2 border border-border px-2 py-1.5 text-start text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <Chevron aria-hidden className="size-4 shrink-0 text-sidebar-muted-foreground" />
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
      <span className="shrink-0 text-sidebar-muted-foreground text-xs tabular-nums">
        {start === end ? start : `${start} – ${end}`}
      </span>
    </button>
  );
}
