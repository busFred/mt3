import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { ComposerContextClipboardFragment } from "@t3tools/contracts/composerContextClipboard";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import type { ReviewCommentContext } from "../reviewCommentContext";
import { reviewCommentContextRecord } from "./composerContextRecords";
import { showCopySuccessToast } from "./copyThreadReference";

export interface CopyCitationOptions {
  /** Says that it was copied, for a key: a menu or a button that was clicked closes instead. */
  readonly notifySuccess?: boolean | undefined;
}

const proseHtml = (words: string) =>
  `<p>${words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`;

/** Message boxes paste `citation`, everything else the cited words. */
async function writeCitation(
  words: string,
  isProse: boolean,
  fragment: ComposerContextClipboardFragment | null,
  options: CopyCitationOptions | undefined,
): Promise<void> {
  const encoded = fragment && encodeComposerContextFragment(fragment);
  try {
    const didCopy = await writeTextToClipboard(
      words,
      {
        target: "citation",
        unavailableMessage: msg("Clipboard API is unavailable while copying text."),
        failureMessage: msg("Failed to copy text to the clipboard."),
      },
      encoded
        ? {
            [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encoded,
            ...(isProse ? { "text/html": proseHtml(words) } : {}),
          }
        : undefined,
    );
    if (!didCopy || !options?.notifySuccess) return;
    const m = await getMessages();
    showCopySuccessToast(m(msg("Citation copied")), words.replace(/\s+/g, " ").slice(0, 120));
  } catch (error) {
    console.error(error);
    const m = await getMessages();
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Failed to copy the citation")),
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      }),
    );
  }
}

export function copyAssistantCitation(
  citation: AssistantCitation,
  options?: CopyCitationOptions,
): Promise<void> {
  const { environmentId, threadId, text } = citation;
  return writeCitation(
    text,
    true,
    {
      version: 1,
      source: { environmentId, threadId },
      records: [],
      citation: serializeAssistantCitation(citation),
    },
    options,
  );
}

export function copyReviewComment(
  comment: ReviewCommentContext,
  source: ComposerContextClipboardFragment["source"],
  options?: CopyCitationOptions,
): Promise<void> {
  const record = reviewCommentContextRecord(comment);
  return writeCitation(
    comment.diff || record.label,
    comment.fenceLanguage === "text",
    { version: 1, source, records: [record], citation: formatComposerContextReference(record) },
    options,
  );
}

/** Copies a citation that is text itself, such as a figure of an update page. */
export const copyCitedText = (text: string, options?: CopyCitationOptions): Promise<void> =>
  writeCitation(text, true, null, options);
