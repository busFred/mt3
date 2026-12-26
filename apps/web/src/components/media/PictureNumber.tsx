import { cn } from "~/lib/utils";

/** Tells one picture of a message from the others: on the picture and on its name in the text. */
export function PictureNumber({ value, className }: { value: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-picture-number={value}
      className={cn(
        "flex h-[1.4em] min-w-[1.4em] shrink-0 items-center justify-center bg-foreground px-1 text-2xs leading-none font-semibold text-background tabular-nums select-none",
        className,
      )}
    >
      {value}
    </span>
  );
}
