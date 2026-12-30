import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SessionPin } from "@t3tools/contracts/sessionDrafts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { PinIcon } from "lucide-react";
import { createContext, type MouseEvent, type ReactNode, use, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { isElementOfAnyWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { addToTextMenu } from "../../textMenu";
import type { ChatMessage } from "../../types";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { pinOf } from "./messageList.logic";
import { isOnSelectedCopy } from "./timelineColumnSelection";

interface MessagePins {
  readonly pins: ReadonlyArray<SessionPin>;
  readonly setPin: (pin: SessionPin, isPinned: boolean) => void;
  /** No for a message on its way: if it fails, nothing is left to go to. */
  readonly canPin: (message: ChatMessage) => boolean;
}

/** Null where a session keeps no pins, or this person may not change it. */
export const MessagePinsCtx = createContext<MessagePins | null>(null);

const NO_PINS = "[]";
/** The list comes by its own way after the answer to the request, and may be on its way for a while. */
const LIST_ARRIVES_WITHIN_MS = 10_000;

interface PinChange {
  readonly threadId: ThreadId;
  readonly pin: SessionPin;
  readonly isPinned: boolean;
  /** Until then the list may still agree by chance, from before a change that came first. */
  readonly isSaved: boolean;
}

function withChanges(pins: ReadonlyArray<SessionPin>, changes: ReadonlyArray<PinChange>) {
  const byId = new Map(pins.map((pin) => [pin.messageId, pin]));
  for (const { pin, isPinned } of changes) {
    if (!isPinned) byId.delete(pin.messageId);
    else if (!byId.has(pin.messageId)) byId.set(pin.messageId, pin);
  }
  return [...byId.values()].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

export function MessagePinsProvider(props: {
  readonly isOn: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly unsent: ReadonlyArray<ChatMessage>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { isOn, environmentId, threadId, unsent } = props;
  const live = useEnvironmentQuery(
    isOn ? sessionDraftEnvironment.live({ environmentId, input: { threadId } }) : null,
  );
  const send = useAtomCommand(sessionDraftEnvironment.setPin, { reportFailure: false });
  // The same subscription tells about every pause in typing, which must not draw the chat again.
  const key = live.data?.pins ? JSON.stringify(live.data.pins) : NO_PINS;
  const [changes, setChanges] = useState<ReadonlyArray<PinChange>>([]);
  const saved = JSON.parse(key) as ReadonlyArray<SessionPin>;
  const isInList = ({ pin, isPinned, isSaved }: PinChange) =>
    isSaved && saved.some(({ messageId }) => messageId === pin.messageId) === isPinned;
  const own = changes.filter((change) => change.threadId === threadId);
  if (own.some(isInList)) {
    setChanges(changes.filter((change) => change.threadId !== threadId || !isInList(change)));
  }
  const pins = withChanges(saved, own);
  const unsentIds = new Set(unsent.map(({ id }) => id));
  const setPin = useStableCallback(async (pin: SessionPin, isPinned: boolean) => {
    const change = { threadId, pin, isPinned, isSaved: false };
    const drop = () => setChanges((all) => all.filter((entry) => entry.pin !== pin));
    setChanges((all) => [...all.filter((e) => e.pin.messageId !== pin.messageId), change]);
    const result = await send({ environmentId, input: { threadId, pin, isPinned } });
    if (result._tag === "Success") {
      setChanges((all) => all.map((e) => (e === change ? { ...change, isSaved: true } : e)));
      setTimeout(drop, LIST_ARRIVES_WITHIN_MS);
      return;
    }
    drop();
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: isPinned ? gt`Could not pin the message` : gt`Could not take the pin away`,
      ...(error instanceof Error ? { description: error.message } : {}),
    });
  });
  return (
    <MessagePinsCtx
      value={
        isOn
          ? {
              pins,
              setPin: (pin, isPinned) => void setPin(pin, isPinned),
              canPin: ({ id, streaming }) => !streaming && !unsentIds.has(id),
            }
          : null
      }
    >
      {props.children}
    </MessagePinsCtx>
  );
}

/** Below a message, beside copy and reply. */
export function MessagePinButton({ message }: { readonly message: ChatMessage }) {
  const gt = useGT();
  const pins = use(MessagePinsCtx);
  if (!pins?.canPin(message)) return null;
  const isPinned = pins.pins.some(({ messageId }) => messageId === message.id);
  const label = isPinned ? gt`Unpin this message` : gt`Pin this message`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-pressed={isPinned}
          aria-label={label}
          onClick={() => pins.setPin(pinOf(message), !isPinned)}
        />
      }
      label={label}
    >
      <PinIcon className={cn("size-3", isPinned && "fill-current text-foreground")} />
    </SharedTooltipTrigger>
  );
}

const OWN_MENU = "a, button, img, video, audio, input, textarea, [contenteditable=true]";

/** A right-click on a message offers to pin it, also under the menu of marked text. */
export function useMessagePinMenu(message: ChatMessage | null) {
  const gt = useGT();
  const pins = use(MessagePinsCtx);
  const pinnable = message !== null && pins?.canPin(message) ? message : null;
  return (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const { target, currentTarget } = event;
    const doc = currentTarget.ownerDocument;
    const isOnOwnMenu = isElementOfAnyWindow(target) && target.closest(OWN_MENU) !== null;
    // The desktop app offers to copy only where the selection itself is.
    const isOnCopy = !isOnOwnMenu && isOnSelectedCopy(event.nativeEvent);
    if (!pinnable && !isOnCopy) return;
    const isPinned = pins?.pins.some(({ messageId }) => messageId === pinnable?.id) === true;
    const items = [
      ...(isOnCopy ? [{ id: "copy", label: gt`Copy` }] : []),
      ...(pinnable
        ? [
            {
              id: "pin-message",
              label: isPinned ? gt`Unpin this message` : gt`Pin this message`,
              ...(isOnCopy ? { separatorBefore: true } : {}),
            },
          ]
        : []),
    ];
    const onPick = (id: string | null | undefined) => {
      if (id === "copy") doc.execCommand("copy");
      if (id === "pin-message" && pinnable) pins?.setPin(pinOf(pinnable), !isPinned);
    };
    if (isOnOwnMenu || (!isOnCopy && doc.getSelection()?.isCollapsed === false)) {
      addToTextMenu({ items, onPick });
      return;
    }
    event.preventDefault();
    void readLocalApi()
      ?.contextMenu.show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
      .then(onPick);
  };
}
