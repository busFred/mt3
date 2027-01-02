import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { Button } from "../ui/button";
import {
  NodeIcon,
  NodeText,
  PAGE_SIZE,
  ProofText,
  sessionOf,
  shownState,
  StateDot,
  useDoneText,
  useNodeName,
} from "./StatusParts";
import { shownBelow, type StatusNode } from "./statusTree.logic";
import type { StatusReading } from "./useStatusReading";
import { useOpenSession } from "./useOpenSession";

const ARROW_CLASS_NAME =
  "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function Line({ depth, children }: { readonly depth: number; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-7.5 border-b">
      {Array.from({ length: depth }, (_, level) => (
        <span key={level} aria-hidden className="w-3 shrink-0 @md/update:w-5.5" />
      ))}
      <div className="flex min-w-0 flex-1 items-center gap-2 py-1">{children}</div>
    </div>
  );
}

function Arrow({
  isOpen,
  label,
  onToggle,
}: {
  readonly isOpen: boolean;
  readonly label: string;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-label={label}
      onClick={onToggle}
      className={ARROW_CLASS_NAME}
    >
      <ChevronRightIcon aria-hidden className={cn("size-3.5", isOpen && "rotate-90")} />
    </button>
  );
}

function Rows({
  nodes,
  listKey,
  depth,
  isFinished,
  reading,
}: {
  readonly nodes: ReadonlyArray<StatusNode>;
  readonly listKey: string;
  readonly depth: number;
  readonly isFinished: boolean;
  readonly reading: StatusReading;
}) {
  const gt = useGT();
  const limit = reading.limitOf(listKey);
  const more = Math.min(PAGE_SIZE, nodes.length - limit);
  return (
    <>
      {nodes.slice(0, limit).map((node) => (
        <Row key={node.key} node={node} depth={depth} isFinished={isFinished} reading={reading} />
      ))}
      {more > 0 ? (
        <li>
          <Line depth={depth}>
            <span aria-hidden className="size-4 shrink-0" />
            <Button
              size="xs"
              variant="outline"
              onClick={() => reading.showMore(listKey)}
            >{gt`Show ${{ count: more }} more`}</Button>
          </Line>
        </li>
      ) : null}
    </>
  );
}

function Row({
  node,
  depth,
  isFinished,
  reading,
}: {
  readonly node: StatusNode;
  readonly depth: number;
  /** It stands among the finished ones, which say what came of them. */
  readonly isFinished: boolean;
  readonly reading: StatusReading;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const { open, rowProps } = useOpenSession();
  const name = useNodeName()(node);
  const session = sessionOf(node);
  const done = useDoneText()(node);
  const { isFolded, below, finished } = shownBelow(node, reading.view);
  const hasBelow = node.below.length + node.finished.length > 0;
  const canFold = hasBelow && reading.view.only === null;
  return (
    <li>
      <Line depth={depth}>
        {canFold ? (
          <Arrow
            isOpen={!isFolded}
            label={gt`Sessions below ${{ name }}`}
            onToggle={() => reading.toggleFold(node.key)}
          />
        ) : (
          <span aria-hidden className="size-4 shrink-0" />
        )}
        <StateDot state={shownState(node, isFolded)} />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
          {session ? (
            <button
              type="button"
              dir={textDirection(name)}
              {...rowProps(session)}
              className={cn(
                "min-w-0 cursor-pointer rounded-sm text-start text-info-foreground outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                hasBelow && "font-semibold",
              )}
            >
              {name}
            </button>
          ) : (
            <span
              dir={textDirection(name)}
              className={cn("wrap-anywhere", node.kind === "group" && "font-semibold")}
            >
              {name}
            </span>
          )}
          <NodeIcon node={node} />
          <span dir="auto" className="min-w-0 wrap-anywhere">
            <NodeText node={node} links />
          </span>
        </span>
        {session && (node.state === "needsYou" || node.state === "stuck") ? (
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            onClick={() => open(session, "pinned")}
          >
            {node.kind === "session" &&
            (node.text?.kind === "asks" || node.text?.kind === "approval")
              ? gt({ context: "verb, answer a session's question" })`Answer`
              : gt`Open session`}
          </Button>
        ) : null}
        {done ? <span className="shrink-0 tabular-nums">{done}</span> : null}
        {isFinished && node.kind === "session" ? (
          <span className="shrink-0">
            <ProofText node={node} />
          </span>
        ) : null}
        <span className="w-8 shrink-0 text-end text-muted-foreground tabular-nums">
          {node.since === null ? null : formatCompactRelativeTime(node.since, m, now)}
        </span>
      </Line>
      {below.length > 0 || finished ? (
        <ul>
          <Rows
            nodes={below}
            listKey={`below:${node.key}`}
            depth={depth + 1}
            isFinished={reading.view.only === "done"}
            reading={reading}
          />
          {finished ? (
            <li>
              <Line depth={depth + 1}>
                <Arrow
                  isOpen={finished.rows !== null}
                  label={gt`Finished sessions below ${{ name }}`}
                  onToggle={() => reading.toggleFinished(node.key)}
                />
                <StateDot state="done" />
                <button
                  type="button"
                  aria-hidden
                  tabIndex={-1}
                  onClick={() => reading.toggleFinished(node.key)}
                  className="cursor-pointer text-start hover:underline"
                >{gt({
                  context: "how many sessions are finished",
                })`${{ count: finished.count }} finished`}</button>
              </Line>
              {finished.rows ? (
                <ul>
                  <Rows
                    nodes={finished.rows}
                    listKey={`finished:${node.key}`}
                    depth={depth + 2}
                    isFinished
                    reading={reading}
                  />
                </ul>
              ) : null}
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

export function StatusList({
  top,
  reading,
}: {
  readonly top: StatusNode;
  readonly reading: StatusReading;
}) {
  return (
    <ul className="mt-3 border-t">
      <Row node={top} depth={0} isFinished={false} reading={reading} />
    </ul>
  );
}
