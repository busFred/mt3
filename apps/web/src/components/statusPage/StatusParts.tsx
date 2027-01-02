import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { LayersIcon } from "lucide-react";
import { createContext, type ReactNode, use } from "react";

import { textDirection } from "~/textDirection";
import { ProjectFavicon, ThreadGroupIcon } from "../ProjectFavicon";
import { type DrawnStatusDot, SidebarDot } from "../sidebar/SidebarStatusDot";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  hidesQuestion,
  type SessionNode,
  type StatusNode,
  type StatusState,
  type WorkEnd,
} from "./statusTree.logic";
import { useOpenSession } from "./useOpenSession";

/** Rows that show at once below one row, until the reader asks for more. */
export const PAGE_SIZE = 50;

/** By `<machine>:<project>`. */
export const StatusProjectsContext = createContext<ReadonlyMap<string, EnvironmentProject>>(
  new Map(),
);

/** The dots of the session list. A session at rest has none there; here it waits or is done. */
const STATE_DOT = {
  needsYou: "attention",
  stuck: "failed",
  working: "working",
  waiting: "waiting",
  done: "unread",
} satisfies Record<StatusState, DrawnStatusDot>;

/** A folded row takes the color of a question inside it, as in the session list. */
export const shownState = (node: StatusNode, isFolded: boolean): StatusState =>
  isFolded && hidesQuestion(node) ? "needsYou" : node.state;

export function useStateName() {
  const gt = useGT();
  return (state: StatusState) => {
    switch (state) {
      case "needsYou":
        return gt({ context: "state of a session: it asks the user" })`needs you`;
      case "stuck":
        return gt({ context: "state of a session: it stopped before its work was done" })`stuck`;
      case "working":
        return gt({ context: "state of a session" })`working`;
      case "waiting":
        return gt({ context: "state of a session" })`waiting`;
      case "done":
        return gt({ context: "state of a session" })`done`;
    }
  };
}

export function StateDot({ state }: { readonly state: StatusState }) {
  const name = useStateName();
  return (
    <span className="flex shrink-0">
      <SidebarDot dot={STATE_DOT[state]} />
      <span className="sr-only">{name(state)}</span>
    </span>
  );
}

const projectIconThread = (node: StatusNode): EnvironmentThreadShell | null =>
  node.kind === "session" ? node.thread : node.kind === "entry" ? node.above : null;

export function NodeIcon({ node }: { readonly node: StatusNode }) {
  const projects = use(StatusProjectsContext);
  const thread = projectIconThread(node);
  const project = thread && projects.get(`${thread.environmentId}:${thread.projectId}`);
  if (node.kind === "group") {
    // As in the session list.
    return node.group.icon ? (
      <ThreadGroupIcon icon={node.group.icon} className="size-4 shrink-0" />
    ) : (
      <LayersIcon aria-hidden className="size-4 shrink-0" />
    );
  }
  return project ? (
    <SharedTooltipTrigger render={<span className="flex shrink-0" />} label={project.title}>
      <ProjectFavicon project={project} className="size-4" defer />
    </SharedTooltipTrigger>
  ) : null;
}

/** The name of a row; for work that no session of the tree has, who has it. */
export function useNodeName() {
  const gt = useGT();
  return (node: StatusNode): string => {
    if (node.kind === "session") return node.thread.title;
    if (node.kind === "group") return node.group.name;
    if (node.ended === "left" && node.claimant?.kind !== "session") return gt`Left behind`;
    if (node.claimant?.kind === "session") return node.claimant.title;
    if (node.claimant?.kind === "person") return node.claimant.name;
    if (node.entry.status === "claimed") return gt`Claimed without a name`;
    return node.entry.takenBy === null ? gt`Nobody yet` : gt`Not started yet`;
  };
}

function SessionLink({
  node,
  title,
}: {
  readonly node: { readonly session: Parameters<ReturnType<typeof useOpenSession>["open"]>[0] };
  readonly title: string;
}) {
  const { rowProps } = useOpenSession();
  return (
    <button
      type="button"
      dir={textDirection(title)}
      {...rowProps(node.session)}
      className="cursor-pointer rounded-sm text-start text-info-foreground outline-none wrap-anywhere hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {title}
    </button>
  );
}

/** What a row works on. In the drawing a box is one button, so nothing in it links. */
export function NodeText({
  node,
  links = false,
}: {
  readonly node: StatusNode;
  readonly links?: boolean;
}) {
  const gt = useGT();
  const parts: ReactNode[] = [];
  const endText = (ended: WorkEnd) =>
    ended === "left" ? gt`left behind, its session was put away` : gt`stopped before it was done`;
  if (node.kind === "entry") {
    parts.push(<bdi key="title">{node.entry.title}</bdi>);
    if (node.claimant?.kind === "gone") parts.push(gt`its session is not here any more`);
    else if (node.ended) parts.push(endText(node.ended));
    if (node.waitsFor.length > 0) {
      parts.push(
        <span key="waits" className="text-muted-foreground">
          {gt({ context: "work that waits for other work, whose names follow" })`waits for`}{" "}
          {node.waitsFor.map(({ title, session }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- two can have one title, and they never move
            <span key={index}>
              {index > 0 ? ", " : null}
              {links && session ? (
                <SessionLink node={{ session }} title={title} />
              ) : (
                <bdi>{title}</bdi>
              )}
            </span>
          ))}
        </span>,
      );
    }
  } else if (node.kind === "session" && node.text) {
    const { text } = node;
    switch (text.kind) {
      case "asks":
        parts.push(
          text.question === null
            ? gt`Asks you something`
            : gt({
                context: "a session asks the user; the question follows",
              })`Asks you: ${{ question: text.question }}`,
        );
        break;
      case "approval":
        parts.push(gt`Asks for your permission`);
        break;
      case "action":
        parts.push(gt`Waits for something only you can do`);
        break;
      case "guest":
        parts.push(gt`A guest's message waits for you`);
        break;
      case "limit":
        parts.push(gt`Reached its usage limit`);
        break;
      case "failed":
        parts.push(gt`Stopped with an error`);
        break;
      case "noNote":
        parts.push(gt`Changes files, but has no note of its work`);
        break;
      case "work":
        parts.push(<bdi key="title">{text.title}</bdi>);
        if (text.more > 0) parts.push(gt`${{ count: text.more }} more`);
        if (text.ended) parts.push(endText(text.ended));
        break;
    }
  }
  if (node.kind === "session" && node.isOld) {
    parts.push(<span key="old" className="text-muted-foreground">{gt`may be old`}</span>);
  }
  return parts.map((part, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- a fixed order of parts
    <span key={index}>
      {index > 0 ? <span aria-hidden> · </span> : null}
      {part}
    </span>
  ));
}

export function useDoneText() {
  const gt = useGT();
  return (node: StatusNode) =>
    node.leaves.total === 0
      ? null
      : gt({
          context: "how many of the sessions below this one are done",
        })`${{ done: node.leaves.done }} of ${{ total: node.leaves.total }} done`;
}

/** What shows that a finished session did something. */
export function ProofText({ node }: { readonly node: SessionNode }) {
  const gt = useGT();
  const { proof } = node;
  if (proof?.url)
    return (
      <a
        href={proof.url}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm text-info-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {proof.label}
      </a>
    );
  if (proof) return <span className="font-mono text-xs">{proof.label}</span>;
  return (
    <span className="text-muted-foreground">
      {node.ended === "failed"
        ? gt`ended with an error`
        : node.ended === "stopped"
          ? gt`was stopped`
          : gt({ context: "no code change is known for a finished session" })`no proof`}
    </span>
  );
}

/** The session a row opens, if it has one. */
export function sessionOf(node: StatusNode) {
  if (node.kind === "session") return scopeThreadRef(node.thread.environmentId, node.thread.id);
  return node.kind === "entry" && node.claimant?.kind === "session" ? node.claimant.ref : null;
}
