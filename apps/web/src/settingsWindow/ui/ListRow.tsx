import { ChevronRightIcon } from "lucide-react";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { HintRow } from "~/components/HintRow";
import { type InfoPoints, InfoText, InfoTip } from "~/components/ui/info-tip";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { useSettingsSearch } from "../searchContext";

/** The rest of a list, folded away behind one row that says how much it holds. */
export function FoldedRows({
  label,
  count,
  children,
}: {
  readonly label: ReactNode;
  readonly count: number;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (useSettingsSearch() || count === 0) return null;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        data-slot="setting-list-row"
        className="flex h-8.75 w-full cursor-pointer items-center border-b border-border px-1.5 text-start text-sm outline-none hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
        onClick={() => setOpen(!open)}
      >
        <ChevronRightIcon
          aria-hidden
          className={cn("me-1 size-3.5 shrink-0 rtl:rotate-180", open && "rotate-90 rtl:rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="ms-3 text-xs text-muted-foreground tabular-nums">{count}</span>
      </button>
      {open ? children : null}
    </>
  );
}

/**
 * One item of a list, such as a machine or an account: 35 px, and the whole row opens it. Without
 * `onOpen` it only tells something, and a long `detail` takes the lines it needs.
 * Give it a status `dot` or an `icon`, not both; a dot only ever means status.
 */
export function ListRow({
  name,
  dot,
  icon,
  detail,
  info,
  indent = false,
  besideArrows = false,
  onOpen,
  children,
}: {
  readonly name: ReactNode;
  /** `label` says the status in words, such as "Online". */
  readonly dot?: { readonly on: boolean; readonly label: string; readonly busy?: boolean };
  readonly icon?: ReactNode;
  /** Muted text at the right. */
  readonly detail?: ReactNode;
  /** The rest of what there is to know: a hint when the mouse rests on the row. */
  readonly info?: InfoPoints;
  readonly indent?: boolean;
  /** Lines a row without an arrow up with rows of the same list that have one. */
  readonly besideArrows?: boolean;
  readonly onOpen?: () => void;
  /** Rows that belong to this one, folded away behind an arrow at its left. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  if (useSettingsSearch()) return null;
  const content = (
    <>
      {dot ? (
        <SharedTooltipTrigger
          label={dot.label}
          render={
            <span
              role="img"
              aria-label={dot.label}
              className={cn(
                "me-2 size-2.5 shrink-0 rounded-full",
                dot.busy ? "border-2 border-info" : dot.on ? "bg-success" : "bg-foreground/28",
              )}
            />
          }
        />
      ) : null}
      {icon ? (
        <span className="me-2.25 flex size-5 shrink-0 items-center justify-center">{icon}</span>
      ) : null}
      <span className={cn("min-w-0 flex-1 truncate", !indent && "font-medium")}>{name}</span>
      {detail ? (
        <span
          className={cn(
            "ms-3 text-xs text-muted-foreground",
            onOpen ? "max-w-1/2 truncate" : "max-w-2/3 text-end",
          )}
        >
          {detail}
        </span>
      ) : null}
    </>
  );
  const isStatic = onOpen === undefined && children === undefined;
  const row = (
    <HintRow
      info={info}
      // Without a button in it, the row itself is what the keyboard reaches to open the hint.
      {...(info && isStatic ? { tabIndex: 0 } : {})}
      data-slot="setting-list-row"
      className={cn(
        "flex w-full items-center border-b border-border px-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        indent && "ps-11",
        onOpen
          ? "h-8.75 has-[[data-slot=setting-list-row-open]:hover]:bg-foreground/6 pointer-coarse:h-11"
          : "min-h-8.75 py-1",
      )}
    >
      {children === undefined ? (
        besideArrows ? (
          <span className="w-4.5 shrink-0" />
        ) : null
      ) : (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={gt`What belongs to it`}
          className="-ms-1.5 flex h-full shrink-0 cursor-pointer items-center ps-1.5 pe-1 outline-none hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:pe-3"
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 rtl:rotate-180", expanded && "rotate-90 rtl:rotate-90")}
          />
        </button>
      )}
      {onOpen === undefined ? (
        content
      ) : (
        <button
          type="button"
          data-slot="setting-list-row-open"
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={onOpen}
        >
          {content}
          <ChevronRightIcon
            aria-hidden
            className="ms-2 size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
          />
        </button>
      )}
      {info ? (
        <>
          <div className="sr-only">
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
  return children === undefined ? (
    row
  ) : (
    <>
      {row}
      {expanded ? children : null}
    </>
  );
}
