import { figureProblems, figureProblemsNote } from "@t3tools/shared/figure";
import { T, useGT, Var } from "gt-react";
import { type ReactNode, use, useState } from "react";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { FigureAnswerContext } from "./figureContexts";
import { TimelineRowActivityCtx, TimelineRowCtx } from "./timelineRowContext";

/** Sends the agent what is wrong with the figures of its last answer, instead of with the next message. */
function AskToFixButton({ problemOf }: { problemOf: (() => string) | undefined }) {
  const gt = useGT();
  const answer = use(FigureAnswerContext);
  const timeline = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);
  const [isAsked, setIsAsked] = useState(false);
  const send = timeline?.canOperateThread ? timeline.onSendAppMessage : undefined;
  // The note speaks of the last answer, and an older one was already told with a later message.
  if (!answer || !send || activity?.latestRunId !== answer.runId) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={isAsked}
      onClick={() => {
        setIsAsked(true);
        const note = figureProblemsNote(figureProblems(answer.text));
        send(`${[problemOf?.(), note].filter(Boolean).join("\n")}\n\nPlease write it again.`).catch(
          () => {
            setIsAsked(false);
            toastManager.add({ type: "error", title: gt`Could not send the message` });
          },
        );
      }}
    >
      {isAsked ? <T>Asked</T> : <T>Ask to fix</T>}
    </Button>
  );
}

export function FigureNote({
  children,
  problemOf,
}: {
  children: ReactNode;
  /** What the text alone does not tell, as with a file that is not there; read when it is sent. */
  problemOf?: () => string;
}) {
  return (
    <div
      data-thread-find-ignore
      className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground select-none"
    >
      <span className="min-w-0">{children}</span>
      <AskToFixButton problemOf={problemOf} />
    </div>
  );
}

/** Below an answer: which of its figures stand without words. A refused one says so itself. */
export default function FigureWordsNotes() {
  const answer = use(FigureAnswerContext);
  if (!answer) return null;
  const alone = figureProblems(answer.text).filter((problem) => problem.kind === "alone");
  const [first] = alone;
  if (first === undefined) return null;
  return (
    <FigureNote>
      <T>
        Fig. <Var>{first.figure}</Var> stands alone. <Var>{first.reason}</Var>
      </T>
    </FigureNote>
  );
}
