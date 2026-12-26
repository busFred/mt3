import { cn } from "~/lib/utils";

/**
 * Where a bar would end at an even pace: a dark line, a little higher than the bar, with a thin gap in
 * the ground's color. It stands beside the bar's track in a `relative` element, not in the track.
 */
export function EvenPaceMark({
  percent,
  className,
}: {
  /** In the bar's own direction: what is left, or what is used. */
  readonly percent: number;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      data-even-pace={percent}
      className={cn(
        "even-pace-mark pointer-events-none absolute -inset-y-1 border-x-2 border-background bg-foreground bg-clip-padding",
        className,
      )}
      style={{ insetInlineStart: `round(${percent}%, 1px)` }}
    />
  );
}
