import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { T, useGT, Var } from "gt-react";
import { CircleHelpIcon } from "lucide-react";
import { use, useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Button } from "../ui/button";
import { InfoText } from "../ui/info-tip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { typedAnswerText } from "../../pendingUserInput";
import { useLayoutMode } from "../../hooks/useSettings";
import { TimelineRowCtx } from "./timelineRowContext";
import { questionDraftKey, usePendingUserInputAnswers } from "../../questionAnswers";

type QuestionItem = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;

/** A question that closed without an answer, and the way back to it. */
export function ClosedQuestionRow({
  environmentId,
  item,
  onReopen,
}: {
  readonly environmentId: EnvironmentId;
  readonly item: QuestionItem;
  readonly onReopen: ((requestId: QuestionItem["requestId"]) => Promise<unknown>) | null;
}) {
  const gt = useGT();
  const { onOpenQuestionCard } = use(TimelineRowCtx);
  const vscodeLayout = useLayoutMode() === "vscode";
  const [opening, setOpening] = useState(false);
  const draftKey = questionDraftKey(environmentId, item.threadId, item.requestId);
  const keepsReply = usePendingUserInputAnswers((answers) =>
    Object.values(answers[draftKey] ?? {}).some((draft) => typedAnswerText(draft) !== ""),
  );
  const hint =
    item.responseMode === "message"
      ? gt`Opens the question again. The agent gets your answer as a message.`
      : gt`The agent no longer waits for this question. Your answer goes out as an ordinary message that quotes it.`;
  const reopenButton =
    onReopen === null ? null : (
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size={vscodeLayout ? "xs" : "sm"}
            variant="outline"
            disabled={opening}
            onClick={() => {
              setOpening(true);
              void onReopen(item.requestId).finally(() => setOpening(false));
            }}
          />
        }
        label={
          // The editor-like layout has one line for the question, and no room for this in it.
          <InfoText
            info={
              vscodeLayout && keepsReply
                ? `${hint} ${gt`Your unsent reply is kept with it.`}`
                : hint
            }
          />
        }
      >
        <T>Answer after all</T>
      </SharedTooltipTrigger>
    );
  // A card that does not block adds what the agent assumes in a paragraph of its own.
  const question = item.questions[0]?.question.split("\n\n")[0] ?? "";
  const { withdrawnReason } = item;
  if (vscodeLayout)
    return (
      <div
        data-v2-item-type="user_input_request"
        className="flex items-center justify-center gap-3 py-1 text-sm"
      >
        <button
          type="button"
          onClick={() => onOpenQuestionCard({ item, answered: null, answeredElsewhere: false })}
          className="flex min-w-0 cursor-pointer items-center gap-2 overflow-hidden text-start hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <CircleHelpIcon aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-0">
            <span className="flex gap-2">
              <span className="shrink-0 font-semibold">
                {withdrawnReason === undefined ? <T>Not answered</T> : <T>Withdrawn</T>}
              </span>
              <span className="min-w-0 truncate" dir="auto">
                {question}
              </span>
            </span>
            {withdrawnReason === undefined ? null : (
              <span className="block text-xs text-muted-foreground wrap-anywhere" dir="auto">
                {withdrawnReason}
              </span>
            )}
          </span>
        </button>
        {reopenButton}
      </div>
    );
  return (
    <div data-v2-item-type="user_input_request" className="flex items-start gap-2.5 py-1">
      <CircleHelpIcon aria-hidden className="mt-3 size-4 shrink-0 text-warning" />
      <div className="flex min-w-0 max-w-full items-center gap-4 rounded-xl border border-border px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="line-clamp-2 text-sm font-semibold wrap-anywhere" dir="auto">
            {question}
          </p>
          <p className="text-xs text-muted-foreground">
            {withdrawnReason !== undefined ? (
              <T>
                The agent withdrew this question: <Var>{withdrawnReason}</Var>
              </T>
            ) : item.responseMode === "message" ? (
              <T>You dismissed this question.</T>
            ) : (
              <T>This question got no answer.</T>
            )}
            {keepsReply && onReopen !== null ? (
              <>
                {" "}
                <T>Your unsent reply is kept with it.</T>
              </>
            ) : null}
          </p>
        </div>
        {reopenButton}
      </div>
    </div>
  );
}
