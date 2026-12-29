import type { ReactNode, Ref } from "react";

import { cn } from "~/lib/utils";

const NOT_EMPTY = "[data-sidebar-row],button,a,input,textarea,[role=button],[role=tab]";

/**
 * The list of the VS Code-like layout in parts with one keyboard order. Projects scroll; what stands
 * above takes the height it needs and scrolls only in a window too low for it and three rows of
 * projects, or while folded projects stand at the bottom. Rows come from the list through the slots.
 */
export function SidebarListParts(props: {
  readonly label: string;
  readonly frameRef: Ref<HTMLDivElement>;
  readonly before: ReactNode;
  /** The workspace whose window this is. */
  readonly heading: ReactNode;
  readonly hasWorkspaces: boolean;
  readonly projectsFolded: boolean;
  readonly topRef: Ref<HTMLUListElement>;
  /** Where the workspaces stand while the projects are folded. */
  readonly bottomRef: Ref<HTMLUListElement>;
  readonly tabsRef: Ref<HTMLUListElement>;
  readonly inert: boolean;
  readonly onEmptyClick: () => void;
  readonly children: ReactNode;
}) {
  const { projectsFolded } = props;
  return (
    <div
      ref={props.frameRef}
      role="region"
      aria-label={props.label}
      onClick={(event) => {
        // A menu or dialog a row opened sends its clicks here too.
        const target = event.target as Element;
        if (event.currentTarget.contains(target) && !target.closest(NOT_EMPTY))
          props.onEmptyClick();
      }}
      // The lower part keeps three rows, whatever the window's height.
      className={cn(
        "relative flex min-h-0 flex-1 flex-col overflow-clip",
        projectsFolded ? "[&>:last-child]:hidden" : "[&>:last-child]:min-h-22.5",
      )}
    >
      <div className="shrink-0 empty:hidden">{props.before}</div>
      {props.heading}
      <div
        data-slot="scroll-area-viewport"
        data-sidebar-list-top=""
        className={cn(
          "min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:none]",
          projectsFolded ? "flex-1" : props.hasWorkspaces && "min-h-7.5",
        )}
      >
        <ul
          ref={props.topRef}
          role="presentation"
          className={cn(
            "relative flex flex-col gap-px pb-px empty:hidden",
            // The Workspaces heading covers an edge while rows are hidden behind it.
            props.hasWorkspaces && !projectsFolded && "**:data-sidebar-row:scroll-my-7.5",
            props.inert && "**:pointer-events-none",
          )}
        />
      </div>
      <ul
        ref={props.bottomRef}
        role="presentation"
        className={cn(
          "relative z-10 flex min-h-7.5 flex-col gap-px overflow-x-hidden overflow-y-auto overscroll-contain pb-px [scrollbar-width:none] empty:hidden",
          props.inert && "**:pointer-events-none",
        )}
      />
      {/* Over the part above, whose last line its own upper line covers. */}
      <ul ref={props.tabsRef} role="presentation" className="relative z-10 shrink-0 pb-px" />
      {props.children}
    </div>
  );
}
