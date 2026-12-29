import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { type KeyboardEvent, type ReactNode, type Ref, type RefObject, useRef } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { cn } from "~/lib/utils";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";

const NOT_EMPTY =
  "[data-sidebar-row],button,a,input,textarea,[role=button],[role=tab],[role=separator]";

const TOP_HEIGHT_KEY = "t3code:sidebar:top-height";
/** The most the upper part takes, in pixels; null for as much as it needs. */
const TopHeight = Schema.NullOr(Schema.Finite);
/** Two rows. */
const TOP_MIN_HEIGHT = 60;
const KEY_STEP = 16;

/** The line above the projects. Pulled up, it lets the part above scroll in less height. */
function TopHeightLine(props: {
  readonly partRef: RefObject<HTMLDivElement | null>;
  readonly height: number | null;
  readonly onHeight: (height: number | null) => void;
}) {
  const gt = useGT();
  const { partRef } = props;
  const show = (height: number | null) => {
    if (partRef.current) partRef.current.style.maxHeight = height === null ? "" : `${height}px`;
  };
  const commit = (height: number) => {
    const whole = height >= (partRef.current?.scrollHeight ?? 0);
    const next = whole ? null : Math.round(height);
    show(next);
    props.onHeight(next);
  };
  const {
    cancel: _cancel,
    refresh: _refresh,
    ...handlers
  } = useResizeDrag<HTMLElement>(() => {
    const part = partRef.current;
    if (!part) return null;
    return {
      width: part.offsetHeight,
      edge: "bottom",
      bounds: { min: Math.min(TOP_MIN_HEIGHT, part.scrollHeight), max: part.scrollHeight },
      cancelOnInterrupt: true,
      resize: (height) => {
        show(height);
        return height;
      },
      cleanup: () => show(props.height),
      finish: (height, moved) => {
        if (moved) commit(height);
      },
    };
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const part = partRef.current;
    if (!part) return;
    const steps: Partial<Record<string, number>> = {
      ArrowUp: part.offsetHeight - KEY_STEP,
      ArrowDown: part.offsetHeight + KEY_STEP,
      Home: TOP_MIN_HEIGHT,
      End: part.scrollHeight,
    };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    commit(Math.max(TOP_MIN_HEIGHT, next));
  };
  return (
    <RightPanelResizeHandle
      orientation="horizontal"
      label={gt`Resize the part above the projects`}
      tabIndex={0}
      {...(props.height === null ? {} : { "aria-valuenow": props.height })}
      handlers={handlers}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        show(null);
        props.onHeight(null);
      }}
    />
  );
}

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
  const topPartRef = useRef<HTMLDivElement | null>(null);
  const [topHeight, setTopHeight] = useLocalStorage(TOP_HEIGHT_KEY, null, TopHeight);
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
        ref={topPartRef}
        data-slot="scroll-area-viewport"
        data-sidebar-list-top=""
        className={cn(
          "peer min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:none]",
          projectsFolded ? "flex-1" : props.hasWorkspaces && "min-h-7.5",
        )}
        style={projectsFolded || topHeight === null ? undefined : { maxHeight: topHeight }}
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
      {projectsFolded ? null : (
        <div className="relative z-20 shrink-0 peer-has-[>ul:empty]:hidden">
          <TopHeightLine partRef={topPartRef} height={topHeight} onHeight={setTopHeight} />
        </div>
      )}
      {/* Over the part above, whose last line its own upper line covers. */}
      <ul ref={props.tabsRef} role="presentation" className="relative z-10 shrink-0 pb-px" />
      {props.children}
    </div>
  );
}
