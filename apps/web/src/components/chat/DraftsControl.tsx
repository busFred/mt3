import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SessionDraft, SessionDraftId } from "@t3tools/contracts/sessionDrafts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { BookmarkIcon, SendHorizontalIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { markdownProseDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ComposerBanner } from "./ComposerBanner";
import { formatDraftTime } from "./draftTime";
import { HarmButton } from "./SecondClick";

export const DRAFTS_OPEN_STORAGE_KEY = "t3code:drafts-open:v1";

function nextSendAt(drafts: ReadonlyArray<SessionDraft>): string | null {
  return drafts.reduce<string | null>(
    (next, { sendAt }) =>
      sendAt !== null && (next === null || Date.parse(sendAt) < Date.parse(next)) ? sendAt : next,
    null,
  );
}

export function draftErrorText(error: unknown, m: MessageResolver): string {
  return error instanceof Error
    ? (thrownErrorMessage(error, m) ?? error.message)
    : m(msg("An error occurred."));
}

/** The session's drafts above the message box, kept current while another computer changes them. */
export function DraftsControl(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isConnected: boolean;
  readonly timestampFormat: TimestampFormat;
}) {
  const messages = useMessages();
  const { environmentId, threadId } = props;
  const list = useEnvironmentQuery(
    sessionDraftEnvironment.live({ environmentId, input: { threadId } }),
  ).data;
  const sendNow = useAtomCommand(sessionDraftEnvironment.sendNow, { reportFailure: false });
  const remove = useAtomCommand(sessionDraftEnvironment.remove, { reportFailure: false });
  const [busyId, setBusyId] = useState<SessionDraftId | null>(null);

  const run = async (
    { id, revision }: SessionDraft,
    command: typeof sendNow | typeof remove,
    failureTitle: string,
  ) => {
    setBusyId(id);
    const result = await command({ environmentId, input: { threadId, id, revision } });
    setBusyId(null);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add({
      type: "error",
      title: failureTitle,
      description: draftErrorText(squashAtomCommandFailure(result), messages),
    });
  };

  return (
    <DraftsBar
      drafts={list?.drafts ?? []}
      disabled={!props.isConnected || busyId !== null}
      timestampFormat={props.timestampFormat}
      onSendNow={(draft) => void run(draft, sendNow, messages(msg("Could not send the draft")))}
      onRemove={(draft) => void run(draft, remove, messages(msg("Could not remove the draft")))}
    />
  );
}

export function DraftsBar(props: {
  readonly drafts: ReadonlyArray<SessionDraft>;
  readonly disabled: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly onSendNow: (draft: SessionDraft) => void;
  readonly onRemove: (draft: SessionDraft) => void;
}) {
  const gt = useGT();
  const { drafts, timestampFormat } = props;
  const [open, setOpen] = useLocalStorage(DRAFTS_OPEN_STORAGE_KEY, false, Schema.Boolean);
  const listId = useId();
  if (drafts.length === 0) return null;

  const countLabel = gt`${plural(
    { count: drafts.length },
    {
      one: part`${{ count: drafts.length }} draft`,
      other: part`${{ count: drafts.length }} drafts`,
    },
  )}`;
  const next = nextSendAt(drafts);
  const hasError = drafts.some((draft) => draft.error !== null);

  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        role="region"
        aria-label={countLabel}
        data-session-drafts="true"
        data-chat-composer-collapsed-controls="true"
        className="flex min-h-0 flex-col after:shrink-0"
      >
        <ComposerBanner.Row className="relative rounded-xl hover:bg-foreground/5">
          <ComposerBanner.LeadingToggle expanded={open} />
          <ComposerBanner.Content>
            <ComposerBanner.LeadingIcon>
              <BookmarkIcon />
            </ComposerBanner.LeadingIcon>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              className="flex-none cursor-pointer font-medium text-muted-foreground tabular-nums outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
              // Keep the composer focused; keyboard activation still works.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => setOpen(!open)}
            >
              {countLabel}
            </button>
            {hasError && !open ? (
              <>
                <ComposerBanner.Separator />
                <span className="flex-none font-medium text-destructive-foreground">
                  <T>Not sent</T>
                </span>
              </>
            ) : null}
            {open || next === null ? (
              hasError && !open ? null : (
                <>
                  <ComposerBanner.Separator />
                  <span className="min-w-0 truncate text-muted-foreground">
                    <T>The agent does not see these</T>
                  </span>
                </>
              )
            ) : (
              <>
                <ComposerBanner.Separator />
                <span className="min-w-0 truncate text-muted-foreground tabular-nums">
                  {gt`Next goes out ${{ time: formatDraftTime(next, timestampFormat) }}`}
                </span>
              </>
            )}
          </ComposerBanner.Content>
        </ComposerBanner.Row>
        {open ? (
          <ComposerBanner.Scroll className="max-h-[min(18rem,40dvh)]">
            <ComposerBanner.Children render={<ul id={listId} />}>
              {drafts.map((draft) => {
                const disabled = props.disabled || draft.isSending;
                return (
                  <ComposerBanner.Row
                    key={draft.id}
                    render={<li />}
                    className="rounded-lg hover:bg-foreground/5"
                  >
                    <ComposerBanner.Icon />
                    <ComposerBanner.Content className="flex-wrap">
                      <span
                        className="min-w-0 flex-1 truncate text-foreground @max-[24rem]:basis-full"
                        dir={markdownProseDirection(draft.preview)}
                      >
                        {draft.preview ||
                          gt`${plural(
                            { count: draft.fileCount },
                            {
                              one: part`${{ count: draft.fileCount }} file`,
                              other: part`${{ count: draft.fileCount }} files`,
                            },
                          )}`}
                      </span>
                      {draft.isSending ? (
                        <span className="flex-none text-muted-foreground">
                          <T>Sending</T>
                        </span>
                      ) : draft.sendAt === null ? null : (
                        <span className="flex-none border border-input bg-popover px-1 text-foreground tabular-nums">
                          {formatDraftTime(draft.sendAt, timestampFormat)}
                        </span>
                      )}
                      {draft.error === null ? null : (
                        <span className="basis-full pb-0.5 wrap-anywhere text-destructive-foreground">
                          {gt`Not sent: ${{ reason: draft.error }}`}
                        </span>
                      )}
                    </ComposerBanner.Content>
                    <ComposerBanner.Actions className="flex-nowrap self-start">
                      <SharedTooltipTrigger
                        render={<span className="flex shrink-0" />}
                        label={gt`Send now`}
                      >
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Send draft now`}
                          disabled={disabled}
                          onPointerDown={(event) => event.preventDefault()}
                          onClick={() => props.onSendNow(draft)}
                        >
                          <SendHorizontalIcon />
                        </Button>
                      </SharedTooltipTrigger>
                      <HarmButton
                        size="icon-xs"
                        variant="ghost-muted"
                        target={`${draft.id}:${draft.revision}`}
                        hint={gt`Not removed. Click again to remove this draft.`}
                        title={gt`Remove draft`}
                        aria-label={gt`Remove draft`}
                        disabled={disabled}
                        onPointerDown={(event) => event.preventDefault()}
                        onConfirm={() => props.onRemove(draft)}
                      >
                        <XIcon />
                      </HarmButton>
                    </ComposerBanner.Actions>
                  </ComposerBanner.Row>
                );
              })}
            </ComposerBanner.Children>
          </ComposerBanner.Scroll>
        ) : null}
        <span className="sr-only" aria-live="polite">
          {countLabel}
        </span>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
