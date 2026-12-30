import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";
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
}) {
  return (
    <li
      className={cn(
        sidebarHeadingClassName(props.ground ?? "section", props.hasRows),
        props.ground === "project" && sidebarProjectGroundClassName(undefined),
      )}
    >
      <button
        type="button"
        data-sidebar-row={props.rowKey}
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className="flex h-5 w-full cursor-pointer items-center gap-1.5 ps-1.5 pe-2 text-start text-xs outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
