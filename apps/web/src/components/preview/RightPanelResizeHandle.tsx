import type { ComponentProps } from "react";
import type { ResizableWidthHandlers } from "~/hooks/useResizableWidth";
import { cn } from "~/lib/utils";

interface Props extends Pick<
  ComponentProps<"div">,
  "tabIndex" | "onKeyDown" | "onDoubleClick" | "aria-valuenow" | "aria-valuemin" | "aria-valuemax"
> {
  handlers: ResizableWidthHandlers;
  className?: string;
  label?: string;
  /** "horizontal" is a line between two parts one above the other. */
  orientation?: "vertical" | "horizontal";
}

export function RightPanelResizeHandle({
  handlers,
  className,
  label,
  orientation = "vertical",
  ...separatorProps
}: Props) {
  const horizontal = orientation === "horizontal";
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      {...separatorProps}
      className={cn(
        "group/handle absolute z-40 touch-none select-none",
        horizontal
          ? "inset-x-0 -top-1 h-2 cursor-row-resize outline-none pointer-coarse:-top-2 pointer-coarse:h-4"
          : "inset-y-0 left-0 w-2 cursor-col-resize",
        className,
      )}
      {...handlers}
    >
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bg-transparent transition-colors duration-150",
          horizontal
            ? "inset-x-0 top-1/2 h-0.5 -translate-y-1/2 group-hover/handle:bg-primary group-focus-visible/handle:bg-primary group-active/handle:bg-primary"
            : "inset-y-0 left-0 w-px -translate-x-1/2 group-hover/handle:bg-border group-focus-visible/handle:bg-primary/60 group-active/handle:bg-primary/60",
        )}
      />
    </div>
  );
}
