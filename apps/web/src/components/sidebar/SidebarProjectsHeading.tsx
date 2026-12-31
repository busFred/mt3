import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, CopyMinusIcon, CopyPlusIcon, FolderPlusIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "~/lib/utils";
import { SIDEBAR_HOLDS_OPEN_CLASS_NAME, sidebarHeadingClassName } from "./SidebarSectionLine";
import { SidebarDot, type SidebarStatusDot } from "./SidebarStatusDot";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";
import { useSessionsDot } from "./useSessionsDot";

/** Above the project folders in the VS Code-like layout. The filter narrows the whole list. */
export function SidebarProjectsHeading(props: {
  projectScope: ReactNode;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  hasRows: boolean;
  /** Folded, with the open session inside. */
  holdsOpen: boolean;
  /** Between the arrow and the name, as while the rows are folded away. */
  mark: ReactNode;
  onAddProject: () => void;
  /** Whether a project below is open. */
  hasOpenProject: boolean;
  onFoldAll: (event: MouseEvent, open: boolean) => void;
}) {
  const gt = useGT();
  const empty = props.count === 0;
  return (
    <li
      className={cn(
        sidebarHeadingClassName("section", props.hasRows),
        "flex h-7.5 shrink-0",
        props.holdsOpen && SIDEBAR_HOLDS_OPEN_CLASS_NAME,
      )}
    >
      <h2 className="flex min-w-0 flex-1">
        <button
          type="button"
          data-sidebar-row="projects"
          aria-expanded={empty ? undefined : props.expanded}
          aria-current={props.holdsOpen ? "true" : undefined}
          disabled={empty}
          onClick={props.onToggle}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-1.5 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none",
            !props.holdsOpen && "hover:bg-sidebar-row-hover",
          )}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !props.expanded && "-rotate-90",
              empty && "invisible",
            )}
          />
          {props.expanded ? null : props.mark}
          <span className="min-w-0 truncate font-semibold text-sidebar-foreground">
            <T context="heading of the project folders">Projects</T>
          </span>
          {empty ? null : (
            <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
              {props.count}
            </span>
          )}
        </button>
      </h2>
      <div className="flex shrink-0 items-center pe-1">
        <SidebarHeaderIconButton
          label={props.hasOpenProject ? gt`Collapse all` : gt`Expand all`}
          onClick={(event) => props.onFoldAll(event, !props.hasOpenProject)}
        >
          {props.hasOpenProject ? <CopyMinusIcon /> : <CopyPlusIcon />}
        </SidebarHeaderIconButton>
        {props.projectScope}
        <SidebarHeaderIconButton label={gt`Add project`} onClick={props.onAddProject}>
          <FolderPlusIcon />
        </SidebarHeaderIconButton>
      </div>
    </li>
  );
}

/** The most urgent state among the sessions of the folded projects. */
export function FoldedProjectsDot(props: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly sectionDot: SidebarStatusDot | null;
}) {
  const dot = useSessionsDot(props.threads, props.sectionDot);
  return dot === null ? null : <SidebarDot dot={dot} />;
}
