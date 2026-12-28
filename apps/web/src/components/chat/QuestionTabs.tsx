import type { PendingUserInput } from "~/session-logic";
import { useGT } from "gt-react";
import { DoneIcon } from "~/components/ui/done-icon";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

/** The questions of a card that asks several, to stand near the answer. */
export function QuestionTabs({
  prompt,
  questionIndex,
  isAnswered,
  onShowQuestion,
  className,
}: {
  readonly prompt: PendingUserInput;
  readonly questionIndex: number;
  readonly isAnswered: (questionIndex: number) => boolean;
  readonly onShowQuestion: (questionIndex: number) => void;
  readonly className?: string;
}) {
  const gt = useGT();
  if (prompt.questions.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={gt`Questions`}
      data-question-tabs=""
      className={cn("flex min-w-0 flex-wrap", className)}
    >
      {prompt.questions.map((entry, index) => (
        <button
          key={entry.id}
          type="button"
          aria-current={index === questionIndex ? "step" : undefined}
          className={cn(
            "flex h-7 min-w-0 cursor-pointer items-center gap-1.5 border-b-2 px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-9",
            index === questionIndex
              ? "border-primary font-semibold text-foreground"
              : "border-transparent forced-colors:border-b-0 forced-colors:pb-0.5 text-muted-foreground hover:text-foreground",
          )}
          onClick={() => onShowQuestion(index)}
        >
          {isAnswered(index) ? (
            <DoneIcon role="img" aria-label={gt`Answered`} className="size-4" />
          ) : null}
          <span className="truncate" dir={textDirection(entry.header)}>
            {entry.header}
          </span>
        </button>
      ))}
    </div>
  );
}
