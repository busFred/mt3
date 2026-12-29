import type { ReactNode, Ref } from "react";

import { cn } from "~/lib/utils";

const NOT_EMPTY = "[data-sidebar-row],button,a,input,textarea,[role=button],[role=tab]";

/**
 * The list of the VS Code-like layout in two parts with one keyboard order: sessions and workspaces
 * stay, projects scroll. The upper part takes the height it needs. It scrolls only in a window too
 * low for it and three rows of projects. Its rows are drawn from the list below through the slots.
 */
export function SidebarListParts(props: {
  readonly label: string;
  readonly frameRef: Ref<HTMLDivElement>;
  readonly before: ReactNode;
  /** The workspace whose window this is. */
  readonly heading: ReactNode;
  readonly hasWorkspaces: boolean;
  readonly topRef: Ref<HTMLUListElement>;
  readonly tabsRef: Ref<HTMLUListElement>;
  readonly inert: boolean;
  readonly onEmptyClick: () => void;
  readonly children: ReactNode;
}) {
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
      className="relative flex min-h-0 flex-1 flex-col overflow-clip [&>:last-child]:min-h-22.5"
    >
      <div className="shrink-0 empty:hidden">{props.before}</div>
      {props.heading}
      <div
        data-slot="scroll-area-viewport"
        data-sidebar-list-top=""
        className={cn(
          "min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:none]",
          props.hasWorkspaces && "min-h-7.5",
        )}
      >
        <ul
          ref={props.topRef}
          role="presentation"
          className={cn(
            "relative flex flex-col gap-px pb-px empty:hidden",
            // The Workspaces heading covers an edge while rows are hidden behind it.
            props.hasWorkspaces && "**:data-sidebar-row:scroll-my-7.5",
            props.inert && "**:pointer-events-none",
          )}
        />
      </div>
      {/* Over the part above, whose last line its own upper line covers. */}
      <ul ref={props.tabsRef} role="presentation" className="relative z-10 shrink-0 pb-px" />
      {props.children}
    </div>
  );
}
