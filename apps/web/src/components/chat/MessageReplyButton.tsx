import type { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { useGT } from "gt-react";
import { ReplyIcon } from "lucide-react";
import { use } from "react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { responseContextRecord } from "~/lib/composerContextRecords";
import { readResponseSubagents } from "../../state/entities";
import type { ChatMessage } from "../../types";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TimelineRowCtx } from "./timelineRowContext";

/** Below the agent's answers and the user's own messages. */
export function MessageReplyButton({
  message,
  itemId,
}: {
  message: ChatMessage;
  itemId: TurnItemId;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const isOwn = message.role === "user";
  const label = isOwn ? gt`Reply to this message` : gt`Reply to this response`;
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = (ownerDocument: Document) => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...ownerDocument.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const text = isOwn
      ? assistantCitationsToPlainText(
          replaceComposerContextReferences(message.text, (reference) => reference.label),
        ).trim()
      : message.text;
    const opening = captureAssistantMessageOpening(source ?? null, text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        ...(isOwn ? { isOwn, labelText: text } : {}),
        subagents: isOwn ? [] : readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={(event) => reply(event.currentTarget.ownerDocument)}
          aria-label={label}
        />
      }
      label={label}
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}
