import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, CopyMinusIcon, FolderPlusIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { cn } from "~/lib/utils";
import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { sidebarHeadingClassName } from "./SidebarSectionLine";
import {
  mostUrgentSidebarDot,
  resolveSidebarStatusDot,
  SidebarDot,
  type SidebarStatusDot,
} from "./SidebarStatusDot";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

/** Above the project folders in the VS Code-like layout. The filter narrows the whole list. */
export function SidebarProjectsHeading(props: {
  projectScope: ReactNode;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  hasRows: boolean;
  /** Beside the count, as while the rows are folded away. */
  mark: ReactNode;
  onAddProject: () => void;
  onCollapseAll: (event: MouseEvent) => void;
}) {
  const gt = useGT();
  const empty = props.count === 0;
  return (
    <li className={cn(sidebarHeadingClassName("section", props.hasRows), "flex h-7.5 shrink-0")}>
      <h2 className="flex min-w-0 flex-1">
        <button
          type="button"
          data-sidebar-row="projects"
          aria-expanded={empty ? undefined : props.expanded}
          disabled={empty}
          onClick={props.onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 ps-1.5 text-start text-sm outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !props.expanded && "-rotate-90",
              empty && "invisible",
            )}
          />
          <span className="min-w-0 truncate font-semibold text-sidebar-foreground">
            <T context="heading of the project folders">Projects</T>
          </span>
          {empty ? null : (
            <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground">
              {props.count}
            </span>
          )}
          {props.expanded ? null : props.mark}
        </button>
      </h2>
      <div className="flex shrink-0 items-center pe-1">
        <SidebarHeaderIconButton label={gt`Collapse all`} onClick={props.onCollapseAll}>
          <CopyMinusIcon />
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
  const lastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dot = mostUrgentSidebarDot([
    props.sectionDot,
    ...props.threads.map((thread) => {
      const lastVisitedAt = resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        lastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      );
      return resolveSidebarStatusDot(
        { ...thread, lastVisitedAt },
        hasUnseenCompletion({ ...thread, lastVisitedAt }),
      );
    }),
  ]);
  return dot === null ? null : <SidebarDot dot={dot} />;
}
