import { useGT } from "gt-react";
import { ChevronDownIcon, CopyMinusIcon, CopyPlusIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { keepUnderPointer } from "./keepUnderPointer";
import { useSomeSessionOpen } from "./openSessions";
import {
  SIDEBAR_HOLDS_OPEN_CLASS_NAME,
  sidebarHeadingClassName,
  sidebarProjectGroundClassName,
} from "./SidebarSectionLine";

/** The sections of the list that fold. The user's choice is kept by these names. */
export type SidebarTopSection = "needs-you" | "drafts" | "pinned" | "groups" | "projects";

/** The thin bar over the rows of a section, which folds them. */
export function SectionBar(props: {
  label: string;
  /** Its gray: a section's own, or the lighter one of a project's heading. */
  ground?: "section" | "project";
  count: number;
  expanded: boolean;
  /** Whether rows stand below it. */
  hasRows: boolean;
  /** Folded, with the open session inside. */
  holdsOpen?: boolean;
  onToggle: () => void;
  /** Its place among the rows the arrow keys of the session list go through. */
  rowKey?: string;
  isDropTarget?: boolean | undefined;
  /** Between the arrow and the name, as while the rows are folded away. */
  mark?: ReactNode;
  /** At the end of the bar. */
  action?: ReactNode;
}) {
  return (
    <li
      className={cn(
        sidebarHeadingClassName(props.ground ?? "section", props.hasRows),
        props.ground === "project" && sidebarProjectGroundClassName(undefined),
        props.holdsOpen && SIDEBAR_HOLDS_OPEN_CLASS_NAME,
        "flex",
      )}
    >
      <button
        type="button"
        data-sidebar-row={props.rowKey}
        aria-expanded={props.expanded}
        aria-current={props.holdsOpen ? "true" : undefined}
        onClick={props.onToggle}
        className={cn(
          "flex h-5 min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-1.5 pe-2 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          !props.holdsOpen && "hover:bg-sidebar-row-hover",
        )}
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            !props.expanded && "-rotate-90",
          )}
        />
        {props.mark}
        <span
          className={cn(
            "min-w-0 truncate font-semibold",
            props.isDropTarget ? "text-primary" : "text-sidebar-foreground",
          )}
        >
          {props.label}
        </span>
        <span className="shrink-0 tabular-nums text-sidebar-muted-foreground">{props.count}</span>
      </button>
      {props.action}
    </li>
  );
}

/** The bar over the sessions that need the user, the drafts, the pinned sessions or the groups. */
export function SidebarTopSectionBar({
  section,
  ...props
}: Omit<ComponentProps<typeof SectionBar>, "label" | "rowKey" | "ground"> & {
  section: Exclude<SidebarTopSection, "projects">;
}) {
  const gt = useGT();
  const label = {
    "needs-you": gt`Needs attention`,
    drafts: gt`Drafts`,
    pinned: gt({ context: "sidebar section" })`Pinned`,
    groups: gt({ context: "sidebar section" })`Groups`,
  }[section];
  return <SectionBar {...props} label={label} rowKey={`top:${section}`} />;
}

/** Closes everything in one section while something in it is open, and opens everything otherwise. */
export function SectionFoldButton(props: {
  readonly section: "pinned" | "groups";
  /** Whether its rows are folded away, which leaves nothing open to see. */
  readonly folded: boolean;
  readonly hasOpenGroup: boolean;
  /** Its sessions outside a group that have something below them. */
  readonly sessionKeys: readonly string[];
  readonly onFold: (open: boolean) => void;
}) {
  const gt = useGT();
  const hasOpenSession = useSomeSessionOpen(props.sessionKeys);
  const closes = !props.folded && (props.hasOpenGroup || hasOpenSession);
  const isPinned = props.section === "pinned";
  const label = closes
    ? isPinned
      ? gt`Collapse all pinned`
      : gt`Collapse all groups`
    : isPinned
      ? gt`Expand all pinned`
      : gt`Expand all groups`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-sidebar-action-for={`top:${props.section}`}
          size="icon-micro"
          variant="ghost-muted"
          className="me-1 self-center"
          aria-label={label}
          onClick={(event) => {
            const bar = event.currentTarget.closest("li");
            keepUnderPointer(event, bar?.parentElement ?? null, bar);
            props.onFold(!closes);
          }}
        />
      }
      label={label}
    >
      {closes ? <CopyMinusIcon aria-hidden /> : <CopyPlusIcon aria-hidden />}
    </SharedTooltipTrigger>
  );
}
