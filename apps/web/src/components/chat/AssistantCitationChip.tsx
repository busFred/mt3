import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import type { ResponseContextRecord } from "@t3tools/contracts/composerContext";
import {
  assistantCitationLabel,
  serializeAssistantCitation,
} from "@t3tools/shared/assistantCitations";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import {
  assistantCitationRoute,
  openAssistantCitation,
  useSideChatParentId,
} from "../../lib/assistantCitationNavigation";
import { cn } from "~/lib/utils";
import { useLayoutMode } from "~/hooks/useSettings";
import { ContextChip, ContextChipAction } from "../ContextChip";
import { PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type CitationCommentControls,
  CitationCommentLabel,
  citationLabelParts,
  CitationCommentPopover,
} from "./CitationCommentPopover";
import { LabelWords, type LabelWordsEdits, NO_BREAK, WordsCount } from "./LabelWords";
import { textDirection } from "~/textDirection";

function useCitationSource(citation: AssistantCitation) {
  const navigate = useNavigate();
  const parentThreadId = useSideChatParentId(
    scopeThreadRef(citation.environmentId, citation.threadId),
  );
  const open = () => openAssistantCitation(navigate, citation, parentThreadId);
  const linkProps = {
    ...assistantCitationRoute(citation, parentThreadId),
    "data-markdown-copy": serializeAssistantCitation(citation),
    onClick: (event: ReactMouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      open();
    },
  };
  return { open, linkProps };
}

const flat = (text: string) => text.replace(/\s+/g, " ");

const QUOTED_WORDS_SHOWN = 40;

function shortQuote(text: string): string {
  const characters = Array.from(flat(text).trim());
  if (characters.length <= QUOTED_WORDS_SHOWN) return characters.join("");
  return `${characters
    .slice(0, QUOTED_WORDS_SHOWN)
    .join("")
    .replace(/\s+\S*$/, "")}…`;
}

const commentAsStored = (comment: string) => comment.trim();

export const citationCardClassName =
  "block min-w-0 rounded-lg bg-black/10 px-2.5 py-1.5 text-start text-sm text-muted-foreground! no-underline! wrap-break-word hover:bg-black/14 focus-visible:outline-2 focus-visible:outline-ring dark:bg-black/35 dark:hover:bg-black/50";

export function CitationCardTitle({ children }: { children: ReactNode }) {
  return (
    <span className="block truncate text-xs font-medium text-foreground/80" dir="auto">
      {children}
    </span>
  );
}

/**
 * The card a response shows as inside a message. Clicking it goes to the source; a comment follows
 * as text. `leading` and `trailing` say it starts or ends its block, which already has spacing.
 */
function ResponseCard({
  citation,
  copyMarkdown,
  cardCopyMarkdown = copyMarkdown,
  label,
  title,
  preview,
  comment,
  leading,
  trailing,
}: {
  citation: AssistantCitation;
  copyMarkdown: string;
  cardCopyMarkdown?: string;
  label: string;
  title?: string | undefined;
  preview: ReactNode;
  comment?: ReactNode;
  leading: boolean;
  trailing: boolean;
}) {
  const { linkProps } = useCitationSource(citation);
  return (
    // One copy boundary for the card and its comment, so a copied card carries the comment once.
    <span
      data-markdown-copy={copyMarkdown}
      className={cn("block", !leading && "mt-[0.65rem]", !trailing && "mb-[0.65rem]")}
    >
      <Link
        {...linkProps}
        // A selection inside the card's boundary copies the card here and the comment as text.
        data-markdown-copy={cardCopyMarkdown}
        // The response is findable in its own message; here it is clamped and mostly hidden.
        data-thread-find-ignore
        aria-label={label}
        // The message's markdown styles colour and underline links; a card is neither.
        className={citationCardClassName}
      >
        {title ? <CitationCardTitle>{title}</CitationCardTitle> : null}
        <span className="line-clamp-2" dir={textDirection(citation.text)}>
          {preview}
        </span>
      </Link>
      {comment ? (
        <div className="mt-1.5 [&>:first-child]:mt-0 [&>:last-child]:mb-0">{comment}</div>
      ) : null}
    </span>
  );
}

/** A passage quoted from a response, with its surrounding context and the user's comment. */
export function AssistantCitationEmbed({
  citation,
  comment,
  leading,
  trailing,
}: {
  citation: AssistantCitation;
  comment: ReactNode;
  leading: boolean;
  trailing: boolean;
}) {
  const gt = useGT();
  const wholeResponse = citation.prefix === "" && citation.suffix === "";
  const { comment: _comment, ...quoted } = citation;
  return (
    <ResponseCard
      citation={citation}
      copyMarkdown={serializeAssistantCitation(citation)}
      cardCopyMarkdown={serializeAssistantCitation(quoted)}
      label={gt`Go to quoted response: ${{ label: assistantCitationLabel(quoted) }}`}
      comment={comment}
      leading={leading}
      trailing={trailing}
      preview={
        wholeResponse ? (
          flat(citation.text)
        ) : (
          <>
            {citation.prefix ? `…${flat(citation.prefix)}` : null}
            <mark className="rounded-sm bg-foreground/12 px-0.5 text-foreground">
              {flat(citation.text)}
            </mark>
            {citation.suffix ? `${flat(citation.suffix)}…` : null}
          </>
        )
      }
    />
  );
}

/** The response a message replies to: its subagents, when it had any, and how it starts. */
export function ResponseReplyCard({
  record,
  copyMarkdown,
  leading,
  trailing,
}: {
  record: ResponseContextRecord;
  copyMarkdown: string;
  leading: boolean;
  trailing: boolean;
}) {
  const gt = useGT();
  return (
    <ResponseCard
      citation={record.citation}
      copyMarkdown={copyMarkdown}
      label={
        record.from === "user"
          ? gt`Go to your message: ${{ label: record.label }}`
          : gt`Go to the response this replies to: ${{ label: record.label }}`
      }
      title={
        record.from === "user"
          ? gt({ context: "who wrote the quoted message" })`You`
          : record.subagents?.map((subagent) => subagent.title).join(", ")
      }
      preview={flat(record.citation.text)}
      leading={leading}
      trailing={trailing}
    />
  );
}

/** The citation chip in the composer, with its comment editor. */
export function AssistantCitationChip({
  citation,
  commentWords,
  commentEditor,
}: {
  citation: AssistantCitation;
  commentWords?: {
    readonly edits: LabelWordsEdits;
    /** The words of a comment with formatting or pictures, which only its window can change. */
    readonly formatted: string | null;
  };
  commentEditor?: CitationCommentControls;
}) {
  const gt = useGT();
  const isPlainLabel = useLayoutMode() === "vscode";
  const source = useCitationSource(citation);
  const commentOpen = commentEditor?.open ?? false;
  const [editing, setEditing] = useState(false);
  const comment = citation.comment ?? "";
  const openComment = () => commentEditor?.onOpenChange(true);
  const quoted = shortQuote(citation.text);
  const composerSourceLink = (
    <Link
      {...source.linkProps}
      onClick={(event) => {
        if (commentEditor && event.button === 0 && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          commentEditor.onOpenChange(true);
        } else source.linkProps.onClick(event);
      }}
      className="text-xs text-(--picture-quote) no-underline hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
      dir={textDirection(quoted)}
      aria-label={gt`View cited text: ${{ label: quoted }}`}
    >
      {`“${quoted}”`}
    </Link>
  );
  const cited = {
    label: quoted,
    words: flat(citation.text),
    comment: commentWords?.formatted ?? flat(comment),
  };
  const commentTrigger = isPlainLabel ? (
    <CitationCommentLabel {...cited} commentOpen={commentOpen} openSource={source.open} />
  ) : (
    <PopoverTrigger
      aria-label={citation.comment ? gt`Edit citation comment` : gt`Add comment to citation`}
      data-citation-comment-trigger="true"
      data-label-pencil=""
      render={<ContextChipAction />}
    >
      <PencilIcon aria-hidden="true" />
    </PopoverTrigger>
  );
  const commentPopover = commentEditor ? (
    <CitationCommentPopover
      {...commentEditor}
      identity={serializeAssistantCitation(citation)}
      comment={citation.comment}
      environmentId={citation.environmentId}
      selector={citation}
      findSource={(document) => findAssistantCitationSourceAnchor(document, citation)}
    >
      {commentTrigger}
    </CitationCommentPopover>
  ) : null;
  if (isPlainLabel) {
    const plain = citationLabelParts(cited);
    return (
      <span
        contentEditable={false}
        className="inline-flex min-w-0 max-w-full items-baseline"
        data-assistant-citation-chip="true"
        data-markdown-copy={serializeAssistantCitation(citation)}
      >
        {commentPopover ?? (
          <SharedTooltipTrigger
            render={
              <ContextChip kind="review-comment" render={<Link {...source.linkProps} />}>
                {plain.content}
              </ContextChip>
            }
            label={plain.hint}
          />
        )}
      </span>
    );
  }
  return (
    <ContextChip
      kind="citation"
      contentEditable={false}
      className="picture-tint picture-label"
      data-runs-on=""
      data-assistant-citation-chip="true"
      data-markdown-copy={serializeAssistantCitation(citation)}
      onDoubleClick={openComment}
    >
      <span className="picture-label-name">
        <SharedTooltipTrigger
          render={composerSourceLink}
          label={flat(citation.text)}
          disabled={commentOpen}
        />
        {commentWords && (editing || (comment && commentWords.formatted === null)) ? (
          <>
            {" "}
            <LabelWords
              words={comment}
              asStored={commentAsStored}
              maxLength={ASSISTANT_CITATION_MAX_COMMENT_LENGTH}
              label={gt`Comment on the quote`}
              edits={commentWords.edits}
              onEditing={setEditing}
            />
            {editing ? (
              <WordsCount
                length={comment.length}
                max={ASSISTANT_CITATION_MAX_COMMENT_LENGTH}
                className="ms-1"
              />
            ) : null}
          </>
        ) : comment ? (
          <span className="ms-[0.33em]" dir={textDirection(comment)} onClick={openComment}>
            {commentWords?.formatted ?? flat(comment)}
          </span>
        ) : null}
        {NO_BREAK}
        {commentPopover}
      </span>
    </ContextChip>
  );
}
