import type { ReactNode } from "react";

import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { cn } from "~/lib/utils";

import type { BookDot } from "./beadsTexts";

const DOTS: Record<BookDot, string> = {
  ok: "bg-success",
  ask: "bg-warning",
  off: "bg-foreground/28",
  none: "border border-foreground/40",
};

/** A name with how it is before it and its kind behind it. What the dot says stands in the row too. */
export function Named({
  name,
  dot,
  tag,
}: {
  readonly name: string;
  readonly dot?: BookDot;
  readonly tag?: string | undefined;
}) {
  return (
    <span className="flex items-center">
      {dot === undefined ? null : (
        <span aria-hidden className={cn("me-2 size-2.5 shrink-0 rounded-full", DOTS[dot])} />
      )}
      <span className="min-w-0 truncate">{name}</span>
      {tag ? (
        <span className="ms-2 rounded-sm border border-border px-1.5 text-2xs leading-4 font-normal whitespace-nowrap text-muted-foreground">
          {tag}
        </span>
      ) : null}
    </span>
  );
}

/** One of a few ways, each on a line that says in a few words what it is good for. */
export function WayChoice<Value extends string>({
  label,
  value,
  ways,
  onChange,
}: {
  readonly label: string;
  readonly value: Value;
  readonly ways: ReadonlyArray<{
    readonly value: Value;
    readonly name: ReactNode;
    readonly detail: ReactNode;
  }>;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <RadioGroup aria-label={label} value={value} onValueChange={(next) => onChange(next as Value)}>
      <div>
        {ways.map((way) => (
          <label
            key={way.value}
            className="flex min-h-8.75 cursor-pointer items-center border-b border-border px-1.5 text-sm hover:bg-foreground/6 finger:min-h-11"
          >
            <Radio value={way.value} />
            <span className="min-w-0 flex-1 ps-2 font-medium">{way.name}</span>
            <span className="ms-3 text-xs text-muted-foreground">{way.detail}</span>
          </label>
        ))}
      </div>
    </RadioGroup>
  );
}

/** What went wrong, or what is still missing, below the rows of a screen. */
export const Problem = ({ children }: { readonly children: ReactNode }) =>
  children ? (
    <p role="status" className="mt-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {children}
    </p>
  ) : null;
