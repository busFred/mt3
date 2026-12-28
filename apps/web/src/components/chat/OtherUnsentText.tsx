import type { TimestampFormat } from "@t3tools/contracts/settings";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { T, useGT } from "gt-react";
import { PencilLineIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerBanner } from "./ComposerBanner";
import { formatDraftTime } from "./draftTime";
import type { OtherUnsent } from "./unsentSync";

/** Both computers have unsent text of their own in this session, so the person picks. */
export function OtherUnsentText(props: {
  readonly other: OtherUnsent;
  readonly timestampFormat: TimestampFormat;
  /** Set while something else holds the message box, such as an open question. */
  readonly blockedReason: string | null;
  readonly onUseBoth: () => Promise<void>;
  readonly onUse: () => Promise<void>;
  readonly onKeepMine: () => void;
}) {
  const gt = useGT();
  const [isBusy, setBusy] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const textId = useId();
  const { since, content } = props.other;
  const shown = isOpen && content !== null;
  const title = gt`Other unsent text from another computer, ${{ time: formatDraftTime(since, props.timestampFormat) }}`;
  const run = (work: () => Promise<void>) => {
    setBusy(true);
    void work().finally(() => setBusy(false));
  };
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root role="status" data-other-unsent-text="true">
        <ComposerBanner.Row
          layout="wrap-actions"
          className="relative data-expandable:hover:bg-foreground/5"
          data-expandable={content === null ? undefined : ""}
        >
          {content === null ? (
            <ComposerBanner.Icon>
              <PencilLineIcon />
            </ComposerBanner.Icon>
          ) : (
            <ComposerBanner.LeadingToggle expanded={shown} />
          )}
          <ComposerBanner.Content>
            {content === null ? (
              <span className="min-w-0 truncate text-foreground">{title}</span>
            ) : (
              <button
                type="button"
                aria-expanded={shown}
                aria-controls={shown ? textId : undefined}
                className="min-w-0 cursor-pointer truncate text-foreground outline-none before:absolute before:inset-0 focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
                // Keep the composer focused; keyboard activation still works.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setOpen(!isOpen)}
              >
                {title}
              </button>
            )}
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="relative flex-nowrap">
            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={
                props.blockedReason ??
                gt`Adds the other text below yours. What both start with stays once.`
              }
            >
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy || props.blockedReason !== null}
                onClick={() => run(props.onUseBoth)}
              >
                <T>Use both</T>
              </Button>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={props.blockedReason ?? gt`Your text here moves to the drafts of this session`}
            >
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy || props.blockedReason !== null}
                onClick={() => run(props.onUse)}
              >
                <T>Use the other</T>
              </Button>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={
                content === null
                  ? gt`The other text is not here yet`
                  : gt`Your other computers then show the text of this box`
              }
            >
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={isBusy || content === null}
                onClick={props.onKeepMine}
              >
                <T>Keep mine</T>
              </Button>
            </SharedTooltipTrigger>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {shown ? (
          <ComposerBanner.Scroll className="max-h-[min(18rem,40dvh)]">
            <ComposerBanner.Body
              id={textId}
              className="border-t border-border/50 py-1.5 pe-2 text-sm wrap-anywhere whitespace-pre-wrap text-foreground select-text"
            >
              {replaceComposerContextReferences(content.text, ({ label }) => label)}
              {content.files.length > 0 ? (
                <div className="text-xs text-muted-foreground">{content.files.join(", ")}</div>
              ) : null}
            </ComposerBanner.Body>
          </ComposerBanner.Scroll>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
