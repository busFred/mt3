import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CarriedMessage, FinishedTask } from "@t3tools/shared/agentText";
import { useGT } from "gt-react";
import { CircleXIcon } from "lucide-react";
import { type ReactNode, use } from "react";

import { SideThreadsOpenContext } from "../../hooks/useSideThreadTrigger";
import { useThreadTitle } from "../../state/threadTitles";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { DoneIcon } from "../ui/done-icon";
import { TimelineRowCtx } from "./timelineRowContext";
import { TimelineRowTimestamp } from "./TimelineRowParts";

/** Messages of other agents and finished tasks that reached the agent as one message. */
export function CarriedMessages(props: {
  readonly messages: ReadonlyArray<CarriedMessage>;
  readonly renderText: (text: string) => ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4 text-sm">
      {props.messages.map((message) => (
        <div key={message.id} className="flex min-w-0 flex-col gap-1.5">
          <CarriedMessageHeader message={message} />
          {message.tasks
            ? message.tasks.map((task) => (
                <FinishedTaskRow key={task.id} task={task} renderText={props.renderText} />
              ))
            : props.renderText(message.text)}
        </div>
      ))}
    </div>
  );
}

function CarriedMessageHeader({ message }: { readonly message: CarriedMessage }) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const { kind, threadId, environmentId, programName } = message.sender;
  const ref =
    threadId === undefined
      ? null
      : scopeThreadRef(
          environmentId === undefined
            ? ctx.activeThreadEnvironmentId
            : EnvironmentId.make(environmentId),
          ThreadId.make(threadId),
        );
  const title = useThreadTitle(ref, ctx.activeThreadEnvironmentId);
  const label =
    kind === "server"
      ? "T3 Code"
      : kind === "scheduled-task"
        ? gt`Automation`
        : kind === "user"
          ? gt({ context: "sender of a message: the reader" })`You`
          : (programName ??
            title ??
            gt({ context: "sender of a message from another agent" })`Agent`);
  return (
    <p className="flex min-w-0 items-baseline gap-2 text-message-foreground/80">
      <ThreadName threadId={threadId} environmentId={environmentId} name={label} />
      <TimelineRowTimestamp
        createdAt={message.sentAt}
        timestampFormat={ctx.timestampFormat}
        alwaysVisible
      />
    </p>
  );
}

function FinishedTaskRow(props: {
  readonly task: FinishedTask;
  readonly renderText: (text: string) => ReactNode;
}) {
  const gt = useGT();
  const { title, status, threadId, result } = props.task;
  const words = {
    completed: gt({ context: "subagent status" })`Completed`,
    failed: gt({ context: "subagent status" })`Failed`,
    cancelled: gt({ context: "subagent status" })`Cancelled`,
    interrupted: gt({ context: "subagent status" })`Interrupted`,
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="flex min-w-0 items-center gap-2 font-semibold">
        {status === "completed" ? (
          <DoneIcon role="img" aria-label={words[status]} className="size-3.5 shrink-0" />
        ) : (
          <CircleXIcon
            role="img"
            aria-label={words[status]}
            className={cn("size-3.5 shrink-0", status === "failed" && "text-destructive")}
          />
        )}
        <span data-thread-find-text="true" className="flex min-w-0">
          <ThreadName threadId={threadId} name={title ?? gt`Subagent`} />
        </span>
      </p>
      {result === undefined ? null : props.renderText(result)}
    </div>
  );
}

function ThreadName(props: {
  readonly threadId: string | undefined;
  readonly environmentId?: string | undefined;
  readonly name: string;
}) {
  const { onOpenThread } = use(TimelineRowCtx);
  const canOpen = use(SideThreadsOpenContext);
  const { threadId, environmentId, name } = props;
  if (threadId === undefined || !canOpen)
    return (
      <span className="min-w-0 truncate" dir={textDirection(name)}>
        {name}
      </span>
    );
  return (
    <button
      type="button"
      dir={textDirection(name)}
      onClick={() =>
        onOpenThread(
          ThreadId.make(threadId),
          environmentId === undefined ? undefined : EnvironmentId.make(environmentId),
        )
      }
      className="min-w-0 cursor-pointer truncate underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
    >
      {name}
    </button>
  );
}
