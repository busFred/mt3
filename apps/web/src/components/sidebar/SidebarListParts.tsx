import type { ReactNode, Ref } from "react";

import { cn } from "~/lib/utils";

const NOT_EMPTY = "[data-sidebar-row],button,a,input,textarea,[role=button],[role=tab]";

/**
 * The list of the VS Code-like layout in two parts with one keyboard order: sessions and workspaces
 * stay, projects scroll. The upper part takes at most half the height and then scrolls on
 * its own. Its rows and the Projects heading are drawn from the list below through the slots.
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
          props.heading ? "max-h-[calc(50%---spacing(16.75))]" : "max-h-[calc(50%---spacing(9.5))]",
          props.hasWorkspaces && "min-h-7.25",
        )}
      >
        <ul
          ref={props.topRef}
          role="presentation"
          className={cn(
            "relative flex flex-col gap-px pb-px empty:hidden",
            // The Workspaces heading covers an edge while rows are hidden behind it.
            props.hasWorkspaces && "**:data-sidebar-row:scroll-my-7.25",
            props.inert && "**:pointer-events-none",
          )}
        />
      </div>
      <ul ref={props.tabsRef} role="presentation" className="shrink-0 pb-px" />
      {props.children}
    </div>
  );
}
