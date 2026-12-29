import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, Var, useGT } from "gt-react";
import { useId, useState } from "react";

import { textDirection } from "~/textDirection";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { UserExclamationIcon } from "../UserExclamationIcon";
import { ComposerBanner } from "./ComposerBanner";
import type { ThreadNowItem } from "./ThreadNow";

/** What only the user can do, as a yellow bar on the message box. A click opens the full text. */
export function YourTurnBar({
  item,
  timestampFormat,
}: {
  readonly item: ThreadNowItem;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [workShown, setWorkShown] = useState(false);
  const cardId = useId();
  const { bar, yourTurn } = item;
  if (!bar || !yourTurn) return null;
  const summary = yourTurn.actions.map(({ text }) => text).join(" · ");
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        role="region"
        aria-label={gt`Your turn`}
        variant="attention"
        data-your-turn-bar={open ? "open" : "folded"}
        data-chat-composer-collapsed-controls="true"
        className="flex min-h-0 flex-col text-foreground after:shrink-0"
      >
        <ComposerBanner.Row className="relative">
          <ComposerBanner.LeadingToggle expanded={open} />
          <ComposerBanner.Content>
            <ComposerBanner.LeadingIcon>
              <UserExclamationIcon className="text-foreground" />
            </ComposerBanner.LeadingIcon>
            {/* The time stays outside the alert, which would read it out again. */}
            <span role="alert" className="flex min-w-0">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? cardId : undefined}
                className="flex min-w-0 cursor-pointer gap-1.5 outline-none before:absolute before:inset-0 focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
                // Keep the composer focused; keyboard activation still works.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setOpen(!open)}
              >
                <span className="shrink-0 font-semibold">
                  <T context="the agent waits for something the user must do">Your turn</T>
                </span>
                {open ? null : (
                  <span className="min-w-0 truncate" dir={textDirection(summary)}>
                    {summary}
                  </span>
                )}
              </button>
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="flex-nowrap">
            {open && yourTurn.since !== null ? (
              <span className="flex-none px-1 tabular-nums">
                <T context="how long the agent waits for the user">
                  since <Var>{formatDayAwareTimestamp(yourTurn.since, timestampFormat)}</Var>
                </T>
              </span>
            ) : null}
            {open && bar.stop ? (
              <span className="relative z-10 flex flex-none px-1">{bar.stop}</span>
            ) : null}
            {open ? null : (
              <Button
                size="xs"
                variant="outline"
                className="relative z-10"
                onClick={() => {
                  setOpen(true);
                  setWorkShown(true);
                }}
              >
                <T context="verb, show the command that waits and its output">Show</T>
              </Button>
            )}
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {open ? (
          <ComposerBanner.Scroll id={cardId} className="max-h-[min(18rem,40dvh)]">
            <ComposerBanner.Body className="flex flex-col items-start gap-1 pt-0.5 pb-1.5 text-sm">
              {yourTurn.actions.map(({ taskId, text }) => (
                <p
                  key={taskId}
                  className="whitespace-pre-wrap wrap-anywhere select-text"
                  dir={textDirection(text)}
                >
                  {text}
                </p>
              ))}
              <Button
                size="xs"
                variant="outline"
                aria-expanded={workShown}
                className="mt-1"
                onClick={() => setWorkShown(!workShown)}
              >
                {workShown ? (
                  <T context="verb, hide the command that waits and its output">Hide</T>
                ) : (
                  <T context="verb, show the command that waits and its output">Show</T>
                )}
              </Button>
            </ComposerBanner.Body>
            {workShown ? bar.list : null}
          </ComposerBanner.Scroll>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
