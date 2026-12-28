import { useGT } from "gt-react";
import { type ReactNode, useId } from "react";

import { HintRow } from "~/components/HintRow";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { type InfoPoints, InfoText, InfoTip } from "~/components/ui/info-tip";
import { cn } from "~/lib/utils";

import { useSettingsSearch } from "../searchContext";

/** A row with a tick, for things the user chooses from: one line, its details in a hint. */
export function TickRow({
  checked,
  onChange,
  name,
  detail,
  info,
  indent = false,
  disabled = false,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly name: ReactNode;
  /** What the user has to see before ticking it, muted at the right. */
  readonly detail?: ReactNode;
  readonly info?: InfoPoints;
  readonly indent?: boolean;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const infoId = useId();
  if (useSettingsSearch()) return null;
  return (
    <HintRow
      info={info}
      data-slot="setting-tick-row"
      className={cn(
        "flex min-h-8.75 w-full items-center border-b border-border px-1.5 text-sm pointer-coarse:min-h-11",
        !disabled && "hover:bg-foreground/6",
        indent && "ps-6",
      )}
    >
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={info ? infoId : undefined}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <label
        htmlFor={id}
        className={cn(
          "flex min-w-0 flex-1 items-center self-stretch py-1 ps-2",
          !disabled && "cursor-pointer",
        )}
      >
        <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{name}</span>
        {detail ? (
          <span className="ms-3 max-w-1/2 text-end text-xs text-muted-foreground">{detail}</span>
        ) : null}
      </label>
      {info ? (
        <>
          <div id={infoId} className="sr-only">
            <InfoText info={info} />
          </div>
          <InfoTip
            label={typeof name === "string" ? gt`About ${{ name }}` : gt`More about it`}
            info={info}
          />
        </>
      ) : null}
    </HintRow>
  );
}

/** Beside the heading of rows with a tick: ticks them all, or takes all ticks away. */
export function SelectAllButton({
  all,
  disabled = false,
  onChange,
}: {
  /** Whether every row it is for is ticked. */
  readonly all: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  return (
    <span className="ms-auto">
      <Button size="xs" variant="outline" disabled={disabled} onClick={() => onChange(!all)}>
        {all ? gt`Select none` : gt`Select all`}
      </Button>
    </span>
  );
}
