import { useGT } from "gt-react";
import { ChevronDownIcon, CopyMinusIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useWorkspaceWindow } from "../../workspaces/windows";
import { keepUnderPointer } from "./keepUnderPointer";
import { closeSessions, useSomeSessionOpen } from "./openSessions";
import { sidebarHeadingClassName, sidebarProjectGroundClassName } from "./SidebarSectionLine";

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
  onToggle: () => void;
  /** Its place among the rows the arrow keys of the session list go through. */
  rowKey?: string;
  isDropTarget?: boolean | undefined;
  /** Beside the count, as while the rows are folded away. */
  mark?: ReactNode;
  /** At the end of the bar. */
  action?: ReactNode;
}) {
  return (
    <li
      className={cn(
        sidebarHeadingClassName(props.ground ?? "section", props.hasRows),
        props.ground === "project" && sidebarProjectGroundClassName(undefined),
        "flex",
      )}
    >
      <button
        type="button"
        data-sidebar-row={props.rowKey}
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className="flex h-5 min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-1.5 pe-2 text-start text-xs outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            !props.expanded && "-rotate-90",
          )}
        />
        <span
          className={cn(
            "min-w-0 truncate font-semibold",
            props.isDropTarget ? "text-primary" : "text-sidebar-foreground",
          )}
        >
          {props.label}
        </span>
        <span className="shrink-0 tabular-nums text-sidebar-muted-foreground">{props.count}</span>
        {props.mark}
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

/** Closes the sessions and groups of one section. It is there while one of them is open. */
export function CollapseSectionButton(props: {
  readonly section: "pinned" | "groups";
  readonly sessionKeys: readonly string[];
  readonly hasOpenGroup: boolean;
  readonly onCloseGroups: (sessionKeys: readonly string[]) => void;
}) {
  const gt = useGT();
  const workspaceWindow = useWorkspaceWindow();
  const isSessionOpen = useSomeSessionOpen(props.sessionKeys);
  if (!isSessionOpen && !props.hasOpenGroup) return null;
  const label = props.section === "pinned" ? gt`Collapse all pinned` : gt`Collapse all groups`;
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
            // The button goes with the last open row, and the focus with it.
            bar?.querySelector<HTMLElement>("[data-sidebar-row]")?.focus();
            closeSessions(workspaceWindow, props.sessionKeys);
            props.onCloseGroups(props.sessionKeys);
          }}
        />
      }
      label={label}
    >
      <CopyMinusIcon aria-hidden />
    </SharedTooltipTrigger>
  );
}
