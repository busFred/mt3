import { cn } from "~/lib/utils";

/** The look of a table with a row for each machine: its names stay while the columns scroll. */
export const cellClass =
  "h-9 border-b border-border pe-6 py-1.5 text-start align-middle font-normal whitespace-nowrap";
/** One height for ticks and words, so that they stand on one line. */
export const lineClass = "flex h-5 items-center gap-2";
export const machineCellClass = cn(cellClass, "sticky start-0 z-1 bg-background");
