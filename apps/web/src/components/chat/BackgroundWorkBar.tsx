import { useGT } from "gt-react";
import { useId, useState } from "react";

import { ComposerBanner } from "./ComposerBanner";
import type { ThreadNowItem } from "./ThreadNow";

/** What the thread waits for, as a bar on the message box. A click opens the list. */
export function BackgroundWorkBar({ item }: { readonly item: ThreadNowItem }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const { bar } = item;
  if (!bar) return null;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        role="region"
        aria-label={gt`Background work`}
        data-background-work-bar="true"
        data-chat-composer-collapsed-controls="true"
        className="flex min-h-0 flex-col after:shrink-0"
      >
        <ComposerBanner.Row className="relative rounded-xl hover:bg-foreground/5">
          <ComposerBanner.LeadingToggle expanded={open} />
          <ComposerBanner.Content>
            <ComposerBanner.LeadingIcon>{item.icon}</ComposerBanner.LeadingIcon>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              dir="auto"
              className="min-w-0 cursor-pointer truncate font-medium text-foreground outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
              // Keep the composer focused; keyboard activation still works.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => setOpen(!open)}
            >
              {item.title}
            </button>
            {open || !item.description ? null : (
              // The names give way before the title does.
              <span className="min-w-0 shrink-9999 truncate text-muted-foreground" dir="auto">
                <ComposerBanner.Separator />
                {item.description}
              </span>
            )}
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="flex-nowrap">
            {bar.elapsed ? (
              <span className="flex-none text-muted-foreground">{bar.elapsed}</span>
            ) : null}
            {open && bar.stop ? (
              <span className="relative z-10 flex flex-none px-1">{bar.stop}</span>
            ) : null}
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {open ? (
          <ComposerBanner.Scroll
            id={listId}
            // In a narrow box the name takes the room of what the helper does.
            className="max-h-[min(18rem,40dvh)] @max-[24rem]:[&_[data-subagent-detail]]:hidden @max-[24rem]:[&_[data-subagent-title]]:max-w-none @max-[24rem]:[&_[data-subagent-title]]:shrink"
          >
            {bar.list}
          </ComposerBanner.Scroll>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
