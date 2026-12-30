import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useRef,
} from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { cn } from "~/lib/utils";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";

const NOT_EMPTY =
  "[data-sidebar-row],button,a,input,textarea,[role=button],[role=tab],[role=separator]";

const PROJECTS_HEIGHT_KEY = "t3code:sidebar:projects-height";
/** The most the projects take, in pixels; null for all they need and the sessions leave. */
const ProjectsHeight = Schema.NullOr(Schema.Finite);
/** Three rows of projects, and two of the sessions above them. */
const PROJECTS_MIN_HEIGHT = 90;
const TOP_MIN_HEIGHT = 60;
const KEY_STEP = 16;

const PROJECTS_HEIGHT_VARIABLE = "--projects-height";
const heightVariable = (height: number | null): CSSProperties =>
  height === null ? {} : ({ [PROJECTS_HEIGHT_VARIABLE]: `${height}px` } as CSSProperties);

function show(frame: HTMLElement, height: number | null) {
  if (height === null) frame.style.removeProperty(PROJECTS_HEIGHT_VARIABLE);
  else frame.style.setProperty(PROJECTS_HEIGHT_VARIABLE, `${height}px`);
  frame.toggleAttribute("data-projects-height", height !== null);
}

/** How high the projects are, and how high the line may make them: never more than all of them. */
function measure(frame: HTMLElement) {
  const top = frame.querySelector<HTMLElement>("[data-sidebar-list-top]");
  const projects = frame.lastElementChild;
  const gap = frame.querySelector<HTMLElement>("[data-sidebar-list-gap]");
  if (!top || !gap || !(projects instanceof frame.ownerDocument.defaultView!.HTMLElement))
    return null;
  const scroller = projects.querySelector('[data-slot="scroll-area-viewport"]') ?? projects;
  const height = projects.offsetHeight;
  const whole = scroller.scrollHeight;
  const room =
    gap.offsetHeight + Math.max(0, top.offsetHeight - Math.min(TOP_MIN_HEIGHT, top.scrollHeight));
  const max = Math.max(PROJECTS_MIN_HEIGHT, Math.min(whole, height + room));
  const isAllShown = height >= whole && top.offsetHeight >= top.scrollHeight;
  return { height, bounds: { min: PROJECTS_MIN_HEIGHT, max }, isAllShown };
}

/** The line above the projects. Pulled down, they scroll in less height; pulled up, the sessions do. */
function ProjectsHeightLine(props: {
  readonly lineRef: RefObject<HTMLDivElement | null>;
  readonly height: number | null;
  readonly onHeight: (height: number | null) => void;
}) {
  const gt = useGT();
  const frameOf = () => props.lineRef.current?.parentElement ?? null;
  const commit = (frame: HTMLElement, height: number | null) => {
    show(frame, height);
    // With room for everything, projects opened later show whole too.
    const next = height === null || measure(frame)?.isAllShown ? null : Math.round(height);
    show(frame, next);
    props.onHeight(next);
  };
  const {
    cancel: _cancel,
    refresh: _refresh,
    ...handlers
  } = useResizeDrag<HTMLElement>(() => {
    const frame = frameOf();
    const measured = frame && measure(frame);
    if (!measured) return null;
    return {
      width: measured.height,
      edge: "top",
      bounds: measured.bounds,
      cancelOnInterrupt: true,
      resize: (height) => {
        show(frame, height);
        return height;
      },
      cleanup: () => show(frame, props.height),
      finish: (height, moved) => {
        if (moved) commit(frame, height);
      },
    };
  });
  const onKeyDown = (event: KeyboardEvent) => {
    const frame = frameOf();
    const measured = frame && measure(frame);
    if (!measured) return;
    const { height, bounds } = measured;
    const steps: Partial<Record<string, number>> = {
      ArrowUp: height + KEY_STEP,
      ArrowDown: height - KEY_STEP,
      Home: bounds.min,
      End: bounds.max,
    };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    commit(frame, Math.max(bounds.min, Math.min(bounds.max, next)));
  };
  return (
    <RightPanelResizeHandle
      orientation="horizontal"
      label={gt`Resize the projects`}
      tabIndex={0}
      {...(props.height === null ? {} : { "aria-valuenow": props.height })}
      handlers={handlers}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        const frame = frameOf();
        if (frame) commit(frame, null);
      }}
    />
  );
}

/**
 * The list of the VS Code-like layout in parts with one keyboard order. Sessions grow down from the
 * top, Workspaces and Projects up from the bottom. Projects scroll once the two meet, sessions only
 * in a window too low for them and three rows of projects. The line between the two gives the projects
 * a height of their own, which the sessions make room for. Rows come from the list through the slots.
 */
export function SidebarListParts(props: {
  readonly label: string;
  readonly frameRef: Ref<HTMLDivElement>;
  readonly before: ReactNode;
  /** The workspace whose window this is. */
  readonly heading: ReactNode;
  readonly projectsFolded: boolean;
  readonly topRef: Ref<HTMLUListElement>;
  readonly workspacesRef: Ref<HTMLUListElement>;
  readonly tabsRef: Ref<HTMLUListElement>;
  readonly inert: boolean;
  readonly onEmptyClick: () => void;
  readonly children: ReactNode;
}) {
  const { projectsFolded } = props;
  const lineRef = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useLocalStorage(PROJECTS_HEIGHT_KEY, null, ProjectsHeight);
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
      data-projects-height={height === null ? undefined : ""}
      style={heightVariable(height)}
      // The lower part keeps three rows, whatever the window's height.
      className={cn(
        "group/list relative flex min-h-0 flex-1 flex-col overflow-clip",
        projectsFolded
          ? "[&>:last-child]:hidden"
          : "[&>:last-child]:min-h-22.5 [&>:last-child]:flex-initial [&>:last-child]:shrink-9999 data-projects-height:[&>:last-child]:max-h-(--projects-height) data-projects-height:[&>:last-child]:shrink",
      )}
    >
      <div className="shrink-0 empty:hidden">{props.before}</div>
      {props.heading}
      <div
        data-slot="scroll-area-viewport"
        data-sidebar-list-top=""
        className="peer min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:none] group-data-projects-height/list:min-h-15 group-data-projects-height/list:shrink-9999 has-[>ul:empty]:min-h-0"
      >
        <ul
          ref={props.topRef}
          role="presentation"
          className={cn(
            "relative flex flex-col gap-px pb-px empty:hidden",
            props.inert && "**:pointer-events-none",
          )}
        />
      </div>
      <div data-sidebar-list-gap="" className="grow" />
      <div ref={lineRef} className={cn("relative z-20 shrink-0", projectsFolded && "hidden")}>
        <ProjectsHeightLine lineRef={lineRef} height={height} onHeight={setHeight} />
      </div>
      {/* Over the part above, whose last line its own upper line covers. */}
      <ul
        ref={props.workspacesRef}
        role="presentation"
        className={cn(
          "relative z-10 flex min-h-7.5 flex-col gap-px overflow-x-hidden overflow-y-auto overscroll-contain pb-px [scrollbar-width:none] empty:hidden",
          props.inert && "**:pointer-events-none",
        )}
      />
      <ul ref={props.tabsRef} role="presentation" className="relative z-10 shrink-0 pb-px" />
      {props.children}
    </div>
  );
}
