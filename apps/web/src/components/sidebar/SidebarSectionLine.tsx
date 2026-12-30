import type { ProjectIconColor } from "@t3tools/contracts/project";

import { cn } from "~/lib/utils";
import { projectIconColorClassName } from "../../projectIconColors";

/**
 * The line between two rows of a section, drawn over the lower row's first pixel. It starts beside
 * the section's own line, so they never add up.
 */
export const SECTION_SEPARATOR_CLASS_NAME =
  "relative before:pointer-events-none before:absolute before:z-10 before:start-3 before:end-0 before:top-0 before:border-t before:border-sidebar-border";

/** A row's piece of the line that runs from a section's arrow to its last row. */
export function SidebarSectionLine() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 start-2.75 z-10 border-s border-sidebar-border"
    />
  );
}

export const SIDEBAR_BAND_TINT_CLASS_NAME = "bg-foreground/9 forced-colors:border";
/** What is open, on strong blue. In the session list only from a click on its row until the next one. */
export const SIDEBAR_ROW_OPEN_CLASS_NAME =
  "bg-sidebar-row-open sidebar-row-open-ink hover:bg-sidebar-row-open";
const SIDEBAR_ROW_OPEN_LIGHT_CLASS_NAME =
  "bg-sidebar-row-open-light sidebar-row-open-light-ink hover:bg-sidebar-row-open-light";
/** The open session's row in the list. */
export const sidebarOpenRowClassName = (isClicked: boolean) =>
  isClicked ? SIDEBAR_ROW_OPEN_CLASS_NAME : SIDEBAR_ROW_OPEN_LIGHT_CLASS_NAME;
/** What is folded around the open session: a heading, a line, a group or another session. */
export const SIDEBAR_HOLDS_OPEN_CLASS_NAME = cn(
  SIDEBAR_ROW_OPEN_LIGHT_CLASS_NAME,
  "forced-colors:outline-1 forced-colors:outline-dashed forced-colors:-outline-offset-1",
);

/*
 * The list in levels. A section's or a project's heading and the strip beside its rows are one
 * ground, a turned L. Every level is `3` wide and its last pixel is the line its rows start at, so
 * no line between rows runs into a strip. Whatever stands in the list is as high as its place, with
 * its line on its last pixel: room between two rows shows the list, at some zooms by a pixel more.
 */

/** A heading from edge to edge. Its upper line covers the line of the row before it. */
export const sidebarHeadingClassName = (
  of: "section" | "project",
  /** Whether rows stand below it, which its lower line then ends beside. */
  hasRows: boolean,
) =>
  cn(
    "sidebar-divider-ink relative isolate -my-px list-none border-t pb-px after:pointer-events-none after:absolute after:end-0 after:bottom-0 after:border-b",
    of === "section"
      ? "border-sidebar-section-line bg-sidebar-section after:border-sidebar-section-line"
      : "border-sidebar-project-line after:border-sidebar-project-line",
    hasRows ? "after:start-3" : "after:start-0",
  );

/** A project's own color on its heading and its strip. */
export const sidebarProjectGroundClassName = (color: ProjectIconColor | undefined) =>
  color
    ? cn("border-sidebar-tinted-line bg-sidebar-tinted", projectIconColorClassName(color))
    : "border-sidebar-project-line bg-sidebar-project";

const ROW_LEVEL = {
  0: "after:start-0",
  1: "ps-3 after:start-3",
  2: "ps-6 after:start-6",
} as const;

/** How many levels a row is in: a section or a project is one, a thread group in it the next. */
export type SidebarRowLevel = keyof typeof ROW_LEVEL;

/** A row with the line under it. */
export const sidebarRowClassName = (level: SidebarRowLevel) =>
  cn(
    "relative isolate -mb-px after:pointer-events-none after:absolute after:end-0 after:bottom-0 after:border-b after:border-sidebar-border",
    ROW_LEVEL[level],
  );

const STRIP_CLASS_NAME = "pointer-events-none absolute -top-px bottom-0 start-0 z-10 w-3 border-e";

/** A row's piece of its section's strip. */
export function SidebarSectionStrip() {
  return (
    <span
      aria-hidden
      className={cn(STRIP_CLASS_NAME, "border-sidebar-section-line bg-sidebar-section")}
    />
  );
}

/** A row's piece of the light line beside what a line at the end of a project holds. */
export function SidebarShelfStrip() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute -top-px bottom-0 start-3 z-10 w-3 border-e border-sidebar-border"
    />
  );
}

/** A list whose rows all belong to one section, whose strip runs beside them in one piece. */
export const SIDEBAR_STRIPED_LIST_CLASS_NAME =
  "ps-3 before:pointer-events-none before:absolute before:top-0 before:-bottom-px before:start-0 before:w-3 before:border-e before:border-sidebar-section-line before:bg-sidebar-section";

/** A row's piece of its project's strip, or of its thread group's, which stands in a section. */
export function SidebarProjectStrip(props: {
  color?: ProjectIconColor | undefined;
  inSection?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        STRIP_CLASS_NAME,
        props.inSection && "start-3",
        sidebarProjectGroundClassName(props.color),
      )}
    />
  );
}

/** Behind the row of a thread group in a section: one ground with the strip beside its sessions. */
export function SidebarGroupGround(props: {
  color?: ProjectIconColor | undefined;
  holdsOpen: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute start-3 end-0 -top-px bottom-0 -z-10 border-t",
        sidebarProjectGroundClassName(props.color),
        props.holdsOpen && SIDEBAR_HOLDS_OPEN_CLASS_NAME,
      )}
    />
  );
}

/**
 * A row of an item under a session: a chat, a page, a browser tab, a task. Its color starts beside
 * the line it hangs on. The strip left of it is a clear border, so a click there still opens the row.
 */
export const SIDEBAR_CHILD_ROW_CLASS_NAME =
  "relative flex w-full cursor-pointer items-start gap-2 sidebar-child-row-start rounded-md py-1.25 ps-4.5 pe-2.5 text-start text-sidebar-foreground outline-none select-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
