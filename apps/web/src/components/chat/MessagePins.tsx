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

interface MessagePins {
  readonly pins: ReadonlyArray<SessionPin>;
  readonly setPin: (pin: SessionPin, isPinned: boolean) => void;
}

/** Null where a session keeps no pins, or this person may not change it. */
export const MessagePinsCtx = createContext<MessagePins | null>(null);

const NO_PINS = "[]";
/** The list comes by its own way, a moment after the answer to the request. */
const LIST_ARRIVES_WITHIN_MS = 1_000;

interface PinChange {
  readonly threadId: ThreadId;
  readonly pin: SessionPin;
  readonly isPinned: boolean;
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
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { isOn, environmentId, threadId } = props;
  const live = useEnvironmentQuery(
    isOn ? sessionDraftEnvironment.live({ environmentId, input: { threadId } }) : null,
  );
  const send = useAtomCommand(sessionDraftEnvironment.setPin, { reportFailure: false });
  // The same subscription tells about every pause in typing, which must not draw the chat again.
  const key = live.data?.pins ? JSON.stringify(live.data.pins) : NO_PINS;
  const [changes, setChanges] = useState<ReadonlyArray<PinChange>>([]);
  const pins = withChanges(
    JSON.parse(key) as ReadonlyArray<SessionPin>,
    changes.filter((change) => change.threadId === threadId),
  );
  const setPin = useStableCallback(async (pin: SessionPin, isPinned: boolean) => {
    const change = { threadId, pin, isPinned };
    const drop = () => setChanges((all) => all.filter((entry) => entry !== change));
    setChanges((all) => [...all.filter((e) => e.pin.messageId !== pin.messageId), change]);
    const result = await send({ environmentId, input: { threadId, pin, isPinned } });
    if (result._tag === "Success") {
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
      value={isOn ? { pins, setPin: (pin, isPinned) => void setPin(pin, isPinned) } : null}
    >
      {props.children}
    </MessagePinsCtx>
  );
}

/** Below a message, beside copy and reply. */
export function MessagePinButton({ message }: { readonly message: ChatMessage }) {
  const gt = useGT();
  const pins = use(MessagePinsCtx);
  if (!pins || message.streaming) return null;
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
  if (!pins || message === null || message.streaming) return undefined;
  return (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const isPinned = pins.pins.some(({ messageId }) => messageId === message.id);
    const items = [
      { id: "pin-message", label: isPinned ? gt`Unpin this message` : gt`Pin this message` },
    ];
    const onPick = (id: string | null | undefined) => {
      if (id === "pin-message") pins.setPin(pinOf(message), !isPinned);
    };
    const { target, currentTarget } = event;
    const hasOwnMenu =
      (isElementOfAnyWindow(target) && target.closest(OWN_MENU) !== null) ||
      currentTarget.ownerDocument.getSelection()?.isCollapsed === false;
    if (hasOwnMenu) {
      addToTextMenu({ items, onPick });
      return;
    }
    event.preventDefault();
    void readLocalApi()
      ?.contextMenu.show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
      .then(onPick);
  };
}
