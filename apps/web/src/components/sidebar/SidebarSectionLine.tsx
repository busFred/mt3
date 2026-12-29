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

/**
 * A band from edge to edge, such as a project's heading, with its line below. The margin takes back
 * the list's 1px gap, so whatever follows touches the line.
 */
export const SIDEBAR_BAND_CLASS_NAME = "relative -mb-px list-none border-b border-sidebar-border";
export const SIDEBAR_BAND_TINT_CLASS_NAME = "bg-foreground/9 forced-colors:border";
/** The row of the session that is open in the chat. */
export const SIDEBAR_ROW_OPEN_CLASS_NAME =
  "bg-sidebar-row-open sidebar-row-open-ink hover:bg-sidebar-row-open";

/**
 * The line under a row in the list, drawn over the row's last pixel: room of its own would show the
 * list between the two, at some zooms by a pixel more. Inside a project it starts beside the project's line, and inside
 * a thread group beside the group's, so the strip left of it stays plain. The last row closes with
 * the line of what is around it.
 */
export type SidebarRowLineStart = "edge" | "project" | "group";

const ROW_LINE_START = {
  edge: "after:start-0",
  project: "after:start-3.25",
  group: "after:start-5.75",
} satisfies Record<SidebarRowLineStart, string>;

export const sidebarRowLineClassName = (from: SidebarRowLineStart) =>
  cn(
    "relative -mb-px after:pointer-events-none after:absolute after:end-0 after:bottom-0 after:border-b after:border-sidebar-border",
    ROW_LINE_START[from],
  );

/**
 * A row's own color starts beside the line it hangs on. The strip left of it is a clear border, so
 * a click there still opens the row.
 */
export const SIDEBAR_ROW_COLOR_START = {
  project: {
    surface:
      "border-s-[length:--spacing(3.25)] border-transparent bg-clip-padding forced-colors:border-[Canvas]",
    content: "-ms-3.25",
  },
  section: {
    surface:
      "border-s-[length:--spacing(3)] border-transparent bg-clip-padding forced-colors:border-[Canvas]",
    content: "-ms-3",
  },
};

/** A row of an item under a session: a chat, a page, a browser tab, a task. */
export const SIDEBAR_CHILD_ROW_CLASS_NAME = cn(
  "relative flex w-full cursor-pointer items-start gap-2 rounded-md py-1.25 ps-4.5 pe-2.5 text-start text-sidebar-foreground outline-none select-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
  SIDEBAR_ROW_COLOR_START.section.surface,
);

/** A row's piece of the line that runs from a project's arrow to its last row. */
export function SidebarProjectLine(props: {
  color: ProjectIconColor | undefined;
  /** Ends on the line below it, which runs from edge to edge. */
  last: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        // A border, as contrast themes drop backgrounds.
        "pointer-events-none absolute top-0 start-2.75 z-10 border-s-2",
        props.last ? "bottom-px" : "bottom-0",
        props.color
          ? cn("border-current opacity-50", projectIconColorClassName(props.color))
          : "border-sidebar-border",
      )}
    />
  );
}
