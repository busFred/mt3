import { cn } from "~/lib/utils";

// The edge is a border, the one part of these colors a contrast theme keeps.
const ROW_EDGE =
  "before:pointer-events-none before:absolute before:inset-y-0 before:start-0 before:border-s-3";
// `before` shows where a dragged tab goes.
const TAB_EDGE =
  "after:pointer-events-none after:absolute after:inset-x-0 after:top-0 after:border-t-3";

// An outline, as a ring blurs over two pixels at zooms such as 125 %.
const ROW = {
  rest: "bg-attention/26 hover:bg-attention/36",
  current: "bg-attention/50 outline-solid outline-1 -outline-offset-1 outline-attention-edge",
};
// The same tints on the list's surface, as the tab stands on another one.
const TAB: typeof ROW = {
  rest: "bg-sidebar hover:bg-sidebar bg-linear-to-b from-attention/26 to-attention/26 hover:from-attention/36 hover:to-attention/36",
  current:
    "bg-sidebar bg-linear-to-b from-attention/50 to-attention/50 ring-1 ring-inset ring-attention-edge",
};

/** How a session with anything for the user looks: its row in the list, and its tab. Always yellow. */
export function needsYouSurfaceClassName(current: boolean, place: "row" | "tab" = "row") {
  return cn(
    "text-sidebar-foreground",
    place === "row"
      ? cn(ROW_EDGE, "before:border-attention-edge")
      : cn(TAB_EDGE, "after:border-attention-edge"),
    (place === "row" ? ROW : TAB)[current ? "current" : "rest"],
  );
}
