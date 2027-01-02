import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import {
  NodeIcon,
  NodeText,
  PAGE_SIZE,
  ProofText,
  sessionOf,
  shownState,
  useDoneText,
  useNodeName,
  useStateName,
} from "./StatusParts";
import { BOX_HEIGHT, BOX_WIDTH, drawStatus, type StatusBox } from "./statusDrawing.logic";
import type { StatusNode, StatusState } from "./statusTree.logic";
import type { StatusReading } from "./useStatusReading";
import { useOpenSession } from "./useOpenSession";

const EDGE = {
  needsYou: "border-s-yellow-400",
  stuck: "border-s-error",
  working: "border-s-info",
  waiting: "border-s-muted-foreground/50",
  done: "border-s-success",
} satisfies Record<StatusState, string>;

const BOX_CLASS_NAME =
  "flex size-full flex-col justify-center overflow-hidden border border-s-4 bg-card px-2 py-1 text-start text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function NodeBox({
  node,
  isFolded,
  isFinished,
  reading,
}: {
  readonly node: StatusNode;
  readonly isFolded: boolean;
  readonly isFinished: boolean;
  readonly reading: StatusReading;
}) {
  const gt = useGT();
  const { rowProps } = useOpenSession();
  const name = useNodeName()(node);
  const session = sessionOf(node);
  const stateName = useStateName();
  const done = useDoneText()(node);
  const state = shownState(node, isFolded);
  const canFold = node.below.length + node.finished.length > 0 && reading.view.only === null;
  const Chevron = isFolded ? ChevronRightIcon : ChevronLeftIcon;
  const content: ReactNode = (
    <>
      <span className="flex items-center gap-1.5">
        <span dir={textDirection(name)} className="min-w-0 flex-1 truncate font-semibold">
          {name}
        </span>
        <span className="sr-only">{stateName(state)}</span>
        <NodeIcon node={node} />
      </span>
      <span dir="auto" className={cn("text-xs", done ? "line-clamp-1" : "line-clamp-2")}>
        <NodeText node={node} />
      </span>
      {done ? <span className="text-xs text-muted-foreground tabular-nums">{done}</span> : null}
    </>
  );
  return (
    <>
      {session ? (
        <button
          type="button"
          {...rowProps(session)}
          className={cn(BOX_CLASS_NAME, EDGE[state], "cursor-pointer hover:bg-accent")}
        >
          {content}
        </button>
      ) : (
        <div className={cn(BOX_CLASS_NAME, EDGE[state])}>{content}</div>
      )}
      {isFinished && node.kind === "session" ? (
        <span className="absolute end-2 bottom-1 bg-card ps-1 text-xs">
          <ProofText node={node} />
        </span>
      ) : null}
      {canFold ? (
        <button
          type="button"
          aria-expanded={!isFolded}
          aria-label={gt`Sessions below ${{ name }}`}
          onClick={() => reading.toggleFold(node.key)}
          className="absolute start-full top-1/2 ms-0.5 flex size-4 -translate-y-1/2 cursor-pointer items-center justify-center border bg-background outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Chevron aria-hidden className="size-3" />
        </button>
      ) : null}
    </>
  );
}

function Box({ box, reading }: { readonly box: StatusBox; readonly reading: StatusReading }) {
  const gt = useGT();
  const { of } = box;
  if (of.kind === "node")
    return (
      <NodeBox node={of.node} isFolded={of.isFolded} isFinished={of.isFinished} reading={reading} />
    );
  if (of.kind === "finished")
    return (
      <button
        type="button"
        aria-expanded={reading.view.opened.has(of.above.key)}
        onClick={() => reading.toggleFinished(of.above.key)}
        className={cn(BOX_CLASS_NAME, EDGE.done, "cursor-pointer font-semibold hover:bg-accent")}
      >
        {gt({ context: "how many sessions are finished" })`${{ count: of.count }} finished`}
      </button>
    );
  return (
    <button
      type="button"
      onClick={() => reading.showMore(of.listKey)}
      className={cn(BOX_CLASS_NAME, "cursor-pointer border-s hover:bg-accent")}
    >{gt`Show ${{ count: Math.min(PAGE_SIZE, of.count) }} more`}</button>
  );
}

/** The tree as boxes, each level a column. It scrolls inside the page. */
export function StatusDrawing({
  top,
  reading,
}: {
  readonly top: StatusNode;
  readonly reading: StatusReading;
}) {
  const { boxes, lines, width, height } = drawStatus(top, reading.view, reading.limitOf);
  return (
    // Left to right in every language: the columns are places, not text.
    <div dir="ltr" className="relative mx-auto" style={{ width, height }}>
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0"
        width={width}
        height={height}
        fill="none"
        stroke="currentColor"
      >
        {lines.map(({ key, path }) => (
          <path key={key} d={path} />
        ))}
      </svg>
      {boxes.map((box) => (
        <div
          key={box.key}
          className="absolute"
          style={{ left: box.x, top: box.y, width: BOX_WIDTH, height: BOX_HEIGHT }}
        >
          <Box box={box} reading={reading} />
        </div>
      ))}
    </div>
  );
}
