import { cn } from "~/lib/utils";

/**
 * How long a session has waited: red once it is longer than the user allows, strong until they
 * open it, lighter when they opened it and did not answer.
 */
export type LongWait = "unopened" | "opened";

// The edge is a border, the one part of these colors a contrast theme keeps.
const ROW_EDGE =
  "before:pointer-events-none before:absolute before:inset-y-0 before:start-0 before:border-s-3";
// `before` shows where a dragged tab goes.
const TAB_EDGE =
  "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:border-t-3";

const EDGE = {
  row: {
    yellow: cn(ROW_EDGE, "before:border-attention-edge"),
    red: cn(ROW_EDGE, "before:border-long-wait-edge"),
  },
  tab: {
    yellow: cn(TAB_EDGE, "after:border-attention-edge"),
    red: cn(TAB_EDGE, "after:border-long-wait-edge"),
  },
};

const TINT = {
  row: {
    yellow: {
      light: "bg-attention/26 hover:bg-attention/36",
      strong: "bg-attention/50",
    },
    red: {
      light: "bg-long-wait/20 hover:bg-long-wait/28",
      strong: "bg-long-wait/54 hover:bg-long-wait/62",
    },
  },
  // The same tints on the list's surface, as the tab stands on another one.
  tab: {
    yellow: {
      light:
        "bg-sidebar hover:bg-sidebar bg-linear-to-b from-attention/26 to-attention/26 hover:from-attention/36 hover:to-attention/36",
      strong: "bg-sidebar bg-linear-to-b from-attention/50 to-attention/50",
    },
    red: {
      light:
        "bg-sidebar hover:bg-sidebar bg-linear-to-b from-long-wait/20 to-long-wait/20 hover:from-long-wait/28 hover:to-long-wait/28",
      strong:
        "bg-sidebar hover:bg-sidebar bg-linear-to-b from-long-wait/54 to-long-wait/54 hover:from-long-wait/62 hover:to-long-wait/62",
    },
  },
};

// An outline, as a ring blurs over two pixels at zooms such as 125 %.
const CURRENT = {
  row: {
    yellow: "outline-solid outline-1 -outline-offset-1 outline-attention-edge",
    red: "outline-solid outline-1 -outline-offset-1 outline-long-wait-edge",
  },
  tab: {
    yellow: "ring-1 ring-inset ring-attention-edge",
    red: "ring-1 ring-inset ring-long-wait-edge",
  },
};

/** How a session with anything for the user looks: its row in the list, and its tab. */
export function needsYouSurfaceClassName(
  current: boolean,
  place: "row" | "tab" = "row",
  longWait: LongWait | null = null,
) {
  const color = longWait === null ? "yellow" : "red";
  return cn(
    "text-sidebar-foreground",
    EDGE[place][color],
    TINT[place][color][current || longWait === "unopened" ? "strong" : "light"],
    current && CURRENT[place][color],
  );
}
