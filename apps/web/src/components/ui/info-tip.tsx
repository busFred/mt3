import { InfoIcon } from "lucide-react";
import { Children, type ReactNode } from "react";

import { Button } from "./button";
import { Popover, PopoverPopup, PopoverTrigger } from "./popover";

/** One thing to know, or several, which become bullet points. Empty ones are left out. */
export type InfoPoints = ReactNode | ReadonlyArray<ReactNode>;

const SENTENCE_END = /(?<=[.!?])\s+(?=\p{Lu})/u;

function pointsOf(info: InfoPoints): ReadonlyArray<ReactNode> {
  if (typeof info === "string") return info.split(SENTENCE_END);
  return Array.isArray(info)
    ? info.filter((point) => point !== null && point !== undefined && point !== false)
    : [info as ReactNode];
}

/** Text of a floating hint: tight lines, and a list once there is more than one thing to say. */
export function InfoText({ info }: { readonly info: InfoPoints }) {
  const points = pointsOf(info);
  return (
    <div className="text-xs leading-4.25 [overflow-wrap:anywhere]">
      {points.length > 1 ? (
        <ul className="list-disc ps-3.5">
          {Children.toArray(points.map((point) => <li>{point}</li>))}
        </ul>
      ) : (
        points[0]
      )}
    </div>
  );
}

/** The same details for a finger, which cannot rest on a row: an icon that opens them. */
export function InfoTip({
  label,
  info,
}: {
  /** What the details are about, for a screen reader. */
  readonly label: string;
  readonly info: InfoPoints;
}) {
  return (
    <span className="hidden shrink-0 pointer-coarse:flex">
      <Popover>
        <PopoverTrigger render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} />}>
          <InfoIcon />
        </PopoverTrigger>
        <PopoverPopup align="end" width="md" padding="compact" aria-label={label}>
          <InfoText info={info} />
        </PopoverPopup>
      </Popover>
    </span>
  );
}
