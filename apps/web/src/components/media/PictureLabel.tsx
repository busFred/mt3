import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";
import { ContextChip } from "../ContextChip";

/** Tells one picture of a message from the others: on the picture and on its name in the text. */
export function PictureNumber({ value, className }: { value: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-picture-number={value}
      className={cn("picture-tint picture-number", className)}
    >
      {value}
    </span>
  );
}

/** A picture's name in the text, with its number in a field of its own when it has one. */
export function PictureLabel({
  number,
  children,
  ...props
}: Omit<ComponentProps<typeof ContextChip>, "kind" | "className"> & {
  number?: number | undefined;
}) {
  return (
    <ContextChip {...props} kind="image" className="picture-tint picture-label">
      {number === undefined ? null : <PictureNumber value={number} />}
      <span className="picture-label-name">{children}</span>
    </ContextChip>
  );
}
