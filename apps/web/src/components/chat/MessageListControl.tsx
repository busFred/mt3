import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { T, useGT, useMessages } from "gt-react";
import { MessageSquareIcon, PinIcon, UserIcon } from "lucide-react";
import { type KeyboardEvent, use, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "../../lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MessagePinsCtx } from "./MessagePins";
import {
  type ListedMessage,
  listedPin,
  listMessages,
  messagePreview,
  pinOf,
} from "./messageList.logic";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type Tab = "pinned" | "own" | "answers";
const TABS: readonly Tab[] = ["pinned", "own", "answers"];
const PAGE = 100;

interface MessageListProps {
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly timestampFormat: TimestampFormat;
  /** Null when all of the chat is here. */
  readonly onLoadEarlier: (() => void) | null;
  readonly isLoading: boolean;
  readonly onGoTo: (messageId: string, runId?: RunId | null) => void;
}

/** The button in the chat's header with the pinned messages, and all of the person's and the answers. */
export function MessageListControl({
  target,
  ...props
}: MessageListProps & { readonly target: HTMLElement }) {
  const gt = useGT();
  const pins = use(MessagePinsCtx);
  const [isOpen, setOpen] = useState(false);
  if (!pins) return null;
  const count = pins.pins.length;
  const label = count > 0 ? gt`Pinned messages: ${{ count }}` : gt`Pinned messages`;
  return createPortal(
    <Popover open={isOpen} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        label={label}
        render={<PopoverTrigger render={<Button size="xs" variant="ghost" aria-label={label} />} />}
      >
        <PinIcon className="size-3.5" />
        {count > 0 ? <span className="tabular-nums">{count}</span> : null}
      </SharedTooltipTrigger>
      <PopoverPopup align="start" padding="none" className="w-[min(35rem,calc(100vw-2rem))]">
        <MessageList {...props} onGoTo={(...to) => (setOpen(false), props.onGoTo(...to))} />
      </PopoverPopup>
    </Popover>,
    target,
  );
}

function MessageList({
  rows,
  timestampFormat,
  onLoadEarlier,
  isLoading,
  onGoTo,
}: MessageListProps) {
  const gt = useGT();
  const pins = use(MessagePinsCtx);
  const [tab, setTab] = useState<Tab>("pinned");
  const [limit, setLimit] = useState(PAGE);
  if (!pins) return null;
  const { own, answers } = listMessages(rows);
  const all = { pinned: pins.pins.map(listedPin), own, answers }[tab];
  const shown = tab === "pinned" ? all : all.slice(-limit);
  const earlier =
    tab === "pinned"
      ? null
      : shown.length < all.length
        ? () => setLimit(limit + PAGE)
        : onLoadEarlier && (() => (setLimit(limit + PAGE), onLoadEarlier()));
  const pinnedIds = new Set<string>(pins.pins.map(({ messageId }) => messageId));
  const show = (next: Tab) => {
    setTab(next);
    setLimit(PAGE);
  };
  const labels = {
    pinned: gt({ context: "list of messages" })`Pinned`,
    own: gt`My messages`,
    answers: gt({ context: "the agent's answers" })`Answers`,
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const sideways = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const along = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (sideways !== undefined) {
      event.preventDefault();
      const next = (TABS.indexOf(tab) + sideways + TABS.length) % TABS.length;
      show(TABS[next]!);
      event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
    } else if (along !== undefined) {
      event.preventDefault();
      const buttons = [
        ...event.currentTarget.querySelectorAll<HTMLElement>("[data-listed-message]"),
      ];
      const at = buttons.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLElement);
      const next = at === -1 ? (along === 1 ? 0 : buttons.length - 1) : at + along;
      buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
    }
  };
  return (
    <div onKeyDown={onKeyDown}>
      <div
        role="tablist"
        aria-label={gt`What the list shows`}
        className="flex h-8 border-b border-border bg-muted"
      >
        {TABS.map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={tab === entry}
            tabIndex={tab === entry ? 0 : -1}
            className={cn(
              "flex h-full cursor-pointer items-center gap-1.5 border-e border-t-2 border-e-border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              tab === entry
                ? "border-t-primary bg-popover font-semibold text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
                : "border-t-transparent font-medium text-muted-foreground hover:text-foreground forced-colors:border-t-0",
            )}
            onClick={() => show(entry)}
          >
            {labels[entry]}
            {entry === "pinned" && pins.pins.length > 0 ? (
              <span className="font-normal tabular-nums">{pins.pins.length}</span>
            ) : null}
          </button>
        ))}
      </div>
      <div
        key={tab}
        role="tabpanel"
        aria-label={labels[tab]}
        className="max-h-[min(28rem,60dvh)] overflow-y-auto py-1"
        // The newest stand at the end.
        ref={(node) => void node?.scrollTo({ top: node.scrollHeight })}
      >
        {earlier ? (
          <button
            type="button"
            disabled={isLoading}
            className="flex h-7 w-full cursor-pointer items-center px-3 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
            onClick={earlier}
          >
            {isLoading ? <T>Loading…</T> : <T>Show earlier ones</T>}
          </button>
        ) : null}
        {shown.map((entry) => (
          <ListedMessageRow
            key={entry.messageId}
            entry={entry}
            isPinned={pinnedIds.has(entry.messageId)}
            timestampFormat={timestampFormat}
            onGoTo={onGoTo}
          />
        ))}
        {all.length === 0 && !earlier ? (
          <p className="px-3 py-1.5 text-sm text-muted-foreground">
            {tab === "pinned" ? (
              <T>Pin a message with the pin below it, or with a right-click on it.</T>
            ) : (
              <T>None yet.</T>
            )}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ListedMessageRow(props: {
  readonly entry: ListedMessage;
  readonly isPinned: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly onGoTo: MessageListProps["onGoTo"];
}) {
  const gt = useGT();
  const m = useMessages();
  const pins = use(MessagePinsCtx);
  const { entry, isPinned } = props;
  const { message, messageId, isOwn, sentAt, runId } = entry;
  const text = entry.preview ?? (message ? messagePreview(message) : "");
  const Icon = isOwn ? UserIcon : MessageSquareIcon;
  const pinLabel = isPinned ? gt`Unpin this message` : gt`Pin this message`;
  return (
    <div className="group/listed flex h-7 items-center pe-2 focus-within:bg-accent hover:bg-accent">
      <button
        type="button"
        data-listed-message=""
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 ps-3 pe-2 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => props.onGoTo(messageId, runId)}
      >
        <Icon
          aria-label={isOwn ? gt`Your message` : gt`The agent's message`}
          className="size-3.5 shrink-0"
        />
        <span className="min-w-0 flex-1 truncate">{text || <T>Files without text</T>}</span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatDayAwareTimestamp(sentAt, props.timestampFormat, undefined, undefined, m)}
        </span>
      </button>
      {message === null || pins?.canPin(message) ? (
        <span
          className={cn(
            "flex shrink-0",
            !isPinned &&
              "opacity-0 group-focus-within/listed:opacity-100 group-hover/listed:opacity-100",
          )}
        >
          <SharedTooltipTrigger
            label={pinLabel}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-pressed={isPinned}
                aria-label={pinLabel}
                onClick={() =>
                  pins?.setPin(
                    message
                      ? pinOf(message)
                      : { messageId, isOwn, preview: entry.preview ?? "", sentAt },
                    !isPinned,
                  )
                }
              />
            }
          >
            <PinIcon className={cn("size-3.5", isPinned && "fill-current")} />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </div>
  );
}
