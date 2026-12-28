import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { SessionPin } from "@t3tools/contracts/sessionDrafts";
import { splitsSurrogatePair } from "@t3tools/shared/assistantCitations";

import type { ChatMessage } from "../../types";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { resolveTimelineMinimapPreview } from "./timelineMinimapItems";

const PREVIEW_MAX_CHARS = 200;

export interface ListedMessage {
  readonly messageId: MessageId;
  readonly runId: RunId | null;
  readonly isOwn: boolean;
  readonly sentAt: string;
  /** As written; a pin has only the plain words it was made with. */
  readonly message: ChatMessage | null;
  readonly preview: string | null;
}

const isOwnMessage = (message: ChatMessage) =>
  message.role === "user" && resolveUserMessagePresentation(message).attribution === null;

/** What the person wrote, and each round's last answer. Neither holds what agents wrote to each other. */
export function listMessages(rows: ReadonlyArray<MessagesTimelineRow>) {
  const own: ListedMessage[] = [];
  const answers: ListedMessage[] = [];
  for (const row of rows) {
    if (row.kind !== "message" || row.message.streaming) continue;
    const { message } = row;
    const isOwn = isOwnMessage(message);
    const isAnswer =
      message.role === "assistant" &&
      (row.showAssistantMeta || row.assistantMetaBelow === true) &&
      message.text.trim() !== "";
    if (!isOwn && !isAnswer) continue;
    (isOwn ? own : answers).push({
      messageId: message.id,
      runId: message.runId,
      isOwn,
      sentAt: message.createdAt,
      message,
      preview: null,
    });
  }
  return { own, answers };
}

export const listedPin = (pin: SessionPin): ListedMessage => ({
  ...pin,
  runId: null,
  message: null,
});

/** The first words of a message, without formatting. Empty for one that is only files. */
export function messagePreview(message: ChatMessage): string {
  const isUser = message.role === "user";
  const text = isUser ? resolveUserMessagePresentation(message).text : message.text;
  const start = text
    .trimStart()
    .slice(0, 3 * PREVIEW_MAX_CHARS)
    // In one line, a heading would run into the text under it.
    .replace(/^(#{1,6} .*[^\s.:!?])[ \t]*$/gm, "$1:");
  const preview = resolveTimelineMinimapPreview({
    id: message.id,
    rowIndex: 0,
    userText: isUser ? start : null,
    assistantText: isUser ? null : start,
  });
  const line = preview?.userText ?? preview?.assistantText ?? "";
  return line.slice(0, PREVIEW_MAX_CHARS - (splitsSurrogatePair(line, PREVIEW_MAX_CHARS) ? 1 : 0));
}

export const pinOf = (message: ChatMessage): SessionPin => ({
  messageId: message.id,
  isOwn: isOwnMessage(message),
  preview: messagePreview(message),
  sentAt: message.createdAt,
});
