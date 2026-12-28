import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { PencilLineIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerBanner } from "./ComposerBanner";
import { formatDraftTime } from "./draftTime";

/** Both computers have unsent text of their own in this session, so the person picks one. */
export function OtherUnsentText(props: {
  readonly since: string;
  readonly timestampFormat: TimestampFormat;
  /** Set while something else holds the message box, such as an open question. */
  readonly blockedReason: string | null;
  readonly onUse: () => Promise<void>;
  readonly onKeepMine: () => void;
}) {
  const gt = useGT();
  const [isBusy, setBusy] = useState(false);
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root role="status" data-other-unsent-text="true">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <PencilLineIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content>
            <span className="min-w-0 truncate text-foreground">
              {gt`Other unsent text from another computer, ${{ time: formatDraftTime(props.since, props.timestampFormat) }}`}
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions className="flex-nowrap">
            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={props.blockedReason ?? gt`Your text here moves to the drafts of this session`}
            >
              <Button
                size="xs"
                variant="outline"
                disabled={isBusy || props.blockedReason !== null}
                onClick={() => {
                  setBusy(true);
                  void props.onUse().finally(() => setBusy(false));
                }}
              >
                <T>Use it</T>
              </Button>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={<span className="flex shrink-0" />}
              label={gt`Your other computers then show the text of this box`}
            >
              <Button size="xs" variant="ghost-muted" disabled={isBusy} onClick={props.onKeepMine}>
                <T>Keep mine</T>
              </Button>
            </SharedTooltipTrigger>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
