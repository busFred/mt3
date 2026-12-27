import type { QueuedSendChoice } from "@t3tools/contracts/orchestrationV2";

interface QueueSender {
  readonly choices: () => ReadonlyArray<QueuedSendChoice>;
  readonly send: (choice: QueuedSendChoice) => void;
}

const senders = new Map<string, QueueSender>();

/** A thread's queue card sends its messages, so callers outside it, like the palette, ask it. */
export function registerQueueSender(threadKey: string, sender: QueueSender): () => void {
  senders.set(threadKey, sender);
  return () => {
    if (senders.get(threadKey) === sender) senders.delete(threadKey);
  };
}

export const queueSenderOf = (threadKey: string): QueueSender | undefined => senders.get(threadKey);
