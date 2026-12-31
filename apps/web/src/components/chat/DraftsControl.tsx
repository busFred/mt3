import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isLostTransportCause } from "@t3tools/client-runtime/rpc";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SessionDraft, SessionDraftId } from "@t3tools/contracts/sessionDrafts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { BookmarkIcon, Clock3Icon, PencilIcon, SendHorizontalIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { MessageResolver } from "../../i18n/messages";
import { useEnvironmentQuery } from "../../state/query";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { markdownProseDirection } from "../../textDirection";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { ComposerBanner } from "./ComposerBanner";
import { formatDraftTime } from "./draftTime";
import { HarmButton } from "./SecondClick";
import { SendTimePopup } from "./SendTimePicker";

export const DRAFTS_OPEN_STORAGE_KEY = "t3code:drafts-open:v1";

/** Drafts whose time is off because this computer is opening them, which is no fault to show here. */
export const openingDraftsAtom = Atom.make<ReadonlySet<SessionDraftId>>(
  new Set<SessionDraftId>(),
).pipe(Atom.keepAlive, Atom.withLabel("web-opening-drafts"));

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

/** The connection broke before the answer came, so nobody knows whether the server did it. */
export const isAnswerLost = (result: AtomCommandResult<unknown, unknown>) =>
  result._tag === "Failure" && isLostTransportCause(result.cause);

/** The session's drafts above the message box, kept current while another computer changes them. */
export function DraftsControl(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isConnected: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly editBlockedReason: string | null;
  readonly onEdit: (draft: SessionDraft) => Promise<void>;
}) {
  const messages = useMessages();
  const { environmentId, threadId } = props;
  const list = useEnvironmentQuery(
    sessionDraftEnvironment.live({ environmentId, input: { threadId } }),
  ).data;
  const sendNow = useAtomCommand(sessionDraftEnvironment.sendNow, { reportFailure: false });
  const remove = useAtomCommand(sessionDraftEnvironment.remove, { reportFailure: false });
  const setTime = useAtomCommand(sessionDraftEnvironment.setTime, { reportFailure: false });
  const opening = useAtomValue(openingDraftsAtom);
  const [busyId, setBusyId] = useState<SessionDraftId | null>(null);

  const run = async <A, E>(
    { id, revision }: SessionDraft,
    command: (seen: {
      readonly threadId: ThreadId;
      readonly id: SessionDraftId;
      readonly revision: number;
    }) => Promise<AtomCommandResult<A, E>>,
    failureTitle: string,
  ) => {
    setBusyId(id);
    const result = await command({ threadId, id, revision });
    setBusyId(null);
    if (result._tag !== "Failure") return;
    if (isAnswerLost(result)) {
      toastManager.add({
        type: "warning",
        title: messages(msg("The connection broke, so it may be done already.")),
      });
      return;
    }
    toastManager.add({
      type: "error",
      title: failureTitle,
      description: draftErrorText(squashAtomCommandFailure(result), messages),
    });
  };

  return (
    <DraftsBar
      drafts={(list?.drafts ?? []).map((draft) =>
        opening.has(draft.id) ? { ...draft, error: null } : draft,
      )}
      disabled={!props.isConnected || busyId !== null}
      timestampFormat={props.timestampFormat}
      editBlockedReason={props.editBlockedReason}
      onSendNow={(draft) =>
        void run(
          draft,
          (input) => sendNow({ environmentId, input }),
          messages(msg("Could not send the draft")),
        )
      }
      onEdit={(draft) => {
        setBusyId(draft.id);
        void props.onEdit(draft).finally(() => setBusyId(null));
      }}
      onSetTime={(draft, sendAt) =>
        void run(
          draft,
          (input) => setTime({ environmentId, input: { ...input, sendAt } }),
          messages(msg("Could not change the time")),
        )
      }
      onRemove={(draft) =>
        void run(
          draft,
          (input) => remove({ environmentId, input }),
          messages(msg("Could not remove the draft")),
        )
      }
    />
  );
}

export function DraftsBar(props: {
  readonly drafts: ReadonlyArray<SessionDraft>;
  readonly disabled: boolean;
  readonly timestampFormat: TimestampFormat;
  /** Set while something else holds the message box, such as an open question. */
  readonly editBlockedReason: string | null;
  readonly onSendNow: (draft: SessionDraft) => void;
  readonly onEdit: (draft: SessionDraft) => void;
  readonly onSetTime: (draft: SessionDraft, sendAt: string | null) => void;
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
            <ComposerBanner.Children
              className="divide-y divide-border/50"
              render={<ul id={listId} />}
            >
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
                      <SharedTooltipTrigger
                        render={<span className="flex shrink-0" />}
                        label={props.editBlockedReason ?? gt`Take into the message box to edit`}
                      >
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Edit draft`}
                          disabled={disabled || props.editBlockedReason !== null}
                          onClick={() => props.onEdit(draft)}
                        >
                          <PencilIcon />
                        </Button>
                      </SharedTooltipTrigger>
                      <DraftTimeButton
                        draft={draft}
                        disabled={disabled}
                        timestampFormat={timestampFormat}
                        onSetTime={(sendAt) => props.onSetTime(draft, sendAt)}
                      />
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

function DraftTimeButton(props: {
  readonly draft: SessionDraft;
  readonly disabled: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly onSetTime: (sendAt: string | null) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { sendAt } = props.draft;
  const setTime = (next: string | null) => {
    setOpen(false);
    props.onSetTime(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger render={<span className="flex shrink-0" />} label={gt`Set a time`}>
        <PopoverTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Set a time for the draft`}
              disabled={props.disabled}
            />
          }
        >
          <Clock3Icon />
        </PopoverTrigger>
      </SharedTooltipTrigger>
      <SendTimePopup
        sendAt={sendAt}
        timestampFormat={props.timestampFormat}
        isSaving={props.disabled}
        onSave={setTime}
        onRemoveTime={sendAt === null ? undefined : () => setTime(null)}
        onCancel={() => setOpen(false)}
      />
    </Popover>
  );
}
