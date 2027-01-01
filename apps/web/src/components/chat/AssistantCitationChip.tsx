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
import { MessageCircleIcon, PencilIcon, QuoteIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  findAssistantCitationSourceAnchor,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import {
  assistantCitationRoute,
  openAssistantCitation,
  useSideChatParentId,
} from "../../lib/assistantCitationNavigation";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useNativeTitlebarHeight } from "../../lib/windowControlsOverlay";
import { cn } from "~/lib/utils";
import { useLayoutMode } from "~/hooks/useSettings";
import { ContextChip, ContextChipAction, ContextChipLabel } from "../ContextChip";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useCitationCommentSize } from "./citationCommentSize";
import { movePopup } from "./movePopup";
import {
  AssistantCitationCommentEditor,
  type AssistantCitationCommentEditorHandle,
  type AssistantCitationSpeechTarget,
  type CitationCommentFieldHandle,
  type CitationCommentFieldProps,
} from "./AssistantCitationCommentEditor";
import { resolveAssistantCitationCommentDismissal } from "./assistantCitationCommentDismissal";
import { observeAssistantCitationCommentSource } from "./AssistantCitationSource";
import { composerFloatingLayerProps } from "./composerEventScope";
import { ComposerSurface } from "./ComposerSurface";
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

// Send is optional and both labels are translated. Measure Save before placing it under the click.
function saveOffset(popup: HTMLElement | null) {
  const save = popup?.querySelector("[data-citation-save]");
  if (!popup || !save) return null;
  const button = save.getBoundingClientRect();
  const bounds = popup.getBoundingClientRect();
  return {
    x: bounds.right - button.left - button.width / 2,
    y: bounds.bottom - button.top - button.height / 2,
  };
}

/** Where the comment popup attaches; its in-view check must use the same rect. */
function resolveCommentAnchorRect({ source, range, clickedAt }: AssistantCitationSourceAnchor) {
  const bounds = source.getBoundingClientRect();
  if (clickedAt) {
    return new DOMRect(bounds.left + clickedAt.x, bounds.top + clickedAt.y, 0, 0);
  }
  const rects = range.getClientRects();
  const rect = rects.item(rects.length - 1) ?? range.getBoundingClientRect();
  // Code blocks and tables scroll sideways inside the message, so the cited
  // text can end in their hidden overflow. Base UI only shifts the popup while
  // it still touches the anchor, so clamp the anchor to the message's width.
  const left = Math.min(Math.max(rect.left, bounds.left), bounds.right);
  const right = Math.max(Math.min(rect.right, bounds.right), left);
  return new DOMRect(left, rect.top, right - left, rect.height);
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
  commentEditor?: {
    Field: ComponentType<CitationCommentFieldProps>;
    open: boolean;
    sourceAnchor?: AssistantCitationSourceAnchor | undefined;
    speechTarget?: AssistantCitationSpeechTarget | undefined;
    onOpenChange: (open: boolean) => void;
    onCancel?: () => void;
    /** `newPictures` joined the message with this comment. */
    onSave: (comment: string, newPictures: ReadonlyArray<string>) => boolean;
    onSaveAndSend?: (comment: string, newPictures: ReadonlyArray<string>) => boolean;
    onDraftChange?: (comment: string) => void;
    onRestoreFocus?: () => void;
  };
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const isPlainLabel = useLayoutMode() === "vscode";
  const source = useCitationSource(citation);
  const commentFieldRef = useRef<CitationCommentFieldHandle>(null);
  const commentPopupRef = useRef<HTMLDivElement>(null);
  const draftCommentRef = useRef<string | null>(null);
  const editorRef = useRef<AssistantCitationCommentEditorHandle>(null);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const [unavailableSourceAnchor, setUnavailableSourceAnchor] =
    useState<AssistantCitationSourceAnchor | null>(null);
  const commentOpen = commentEditor?.open ?? false;
  // Where the user moved the popup. While its corner is pulled it stays put too, or it would grow
  // away from the pointer.
  const [pinnedAt, setPinnedAt] = useState<DOMRect | null>(null);
  if (!commentOpen && pinnedAt) setPinnedAt(null);
  const titleBarHeight = useNativeTitlebarHeight();
  const commentSize = useCitationCommentSize();
  const newPictures = () => editorRef.current?.newPictures() ?? [];
  const sourceAnchor = commentEditor?.sourceAnchor;
  const activeSourceAnchor = sourceAnchor === unavailableSourceAnchor ? undefined : sourceAnchor;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the uncommitted comment draft held in a ref once the parent closes the comment editor
  useEffect(() => {
    if (!commentOpen) draftCommentRef.current = null;
  }, [commentOpen]);
  const settleDraft = (reason: string): boolean => {
    const dismissal = resolveAssistantCitationCommentDismissal({
      reason,
      draft: draftCommentRef.current,
      savedComment: citation.comment,
    });
    if (dismissal.kind === "keep-open") return false;
    const joined = newPictures();
    if (dismissal.kind === "close" && joined.length === 0) return true;
    const comment = dismissal.kind === "commit" ? dismissal.comment : (citation.comment ?? "");
    return commentEditor?.onSave(comment, joined) ?? true;
  };
  // Closing unmounts the editor, which would discard its dictation, so it stays open until that lands.
  const settleDraftOnClose = (reason: string): boolean => {
    if (reason === "escape-key") {
      if (editorRef.current?.confirmDiscard()) return false;
      editorRef.current?.cancelDictation();
      return settleDraft(reason);
    }
    const finishing = editorRef.current?.finish((comment) => {
      draftCommentRef.current = comment;
      if (settleDraft(reason)) commentEditor?.onOpenChange(false);
    });
    return !finishing && settleDraft(reason);
  };
  // The timeline virtualizes rows, so a vanished source is routine; the user may still be typing.
  const onSourceUnavailable = useEffectEvent(() => {
    if (sourceAnchor) setUnavailableSourceAnchor(sourceAnchor);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the cited DOM source while the comment editor is open and reacts when it disappears
  useEffect(() => {
    if (!commentOpen || sourceAnchor === unavailableSourceAnchor) return;
    const anchor = sourceAnchor ?? findAssistantCitationSourceAnchor(view.document, citation);
    if (!anchor) return;
    const stopObserving = observeAssistantCitationCommentSource({
      anchor,
      citation,
      onUnavailable: onSourceUnavailable,
    });
    if (!sourceAnchor) return stopObserving;
    // Base UI hides the popup once its anchor scrolls out of view, leaving focus in an unseen editor.
    const { viewport } = sourceAnchor;
    const checkInView = () => {
      const rect = resolveCommentAnchorRect(sourceAnchor);
      const bounds = viewport.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) onSourceUnavailable();
    };
    checkInView();
    viewport.addEventListener("scroll", checkInView, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("scroll", checkInView, { capture: true });
      stopObserving();
    };
  }, [citation, commentOpen, sourceAnchor, unavailableSourceAnchor, view]);
  const popupAnchor = pinnedAt
    ? { getBoundingClientRect: () => pinnedAt }
    : activeSourceAnchor
      ? {
          // Cite can sit in the margin outside the clipped text column. Use the column itself
          // so only its ancestors clip the click point and timeline scrolls still move the popup.
          contextElement: activeSourceAnchor.clickedAt
            ? (activeSourceAnchor.source.closest("[data-timeline-root]") ??
              activeSourceAnchor.source)
            : activeSourceAnchor.source,
          getBoundingClientRect: () => resolveCommentAnchorRect(activeSourceAnchor),
        }
      : undefined;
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
  const plainLabel = (
    <>
      {comment ? <MessageCircleIcon aria-hidden="true" /> : <QuoteIcon aria-hidden="true" />}
      <ContextChipLabel dir={textDirection(quoted)}>{quoted}</ContextChipLabel>
    </>
  );
  const plainHint = (
    <>
      <span className="line-clamp-6">{`“${flat(citation.text)}”`}</span>
      {comment ? (
        <span className="mt-1 line-clamp-6" dir={textDirection(comment)}>
          {commentWords?.formatted ?? flat(comment)}
        </span>
      ) : null}
    </>
  );
  const commentTrigger = isPlainLabel ? (
    <SharedTooltipTrigger
      render={
        <PopoverTrigger
          aria-label={
            comment
              ? gt`Edit citation comment, ${{ label: quoted }}`
              : gt`Add comment to citation, ${{ label: quoted }}`
          }
          data-citation-comment-trigger="true"
          onMouseDown={(event) => {
            // The second press of a double click would take the focus from the comment again.
            if (event.detail > 1) event.preventDefault();
          }}
          onClick={(event) => {
            const opensSource = event.metaKey || event.ctrlKey;
            // The second click of a double click would close what the first one opened.
            if (opensSource || event.detail > 1) event.preventBaseUIHandler();
            if (opensSource) source.open();
          }}
          render={<ContextChip kind="review-comment" render={<button type="button" />} />}
        >
          {plainLabel}
        </PopoverTrigger>
      }
      label={plainHint}
      disabled={commentOpen}
    />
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
    <Popover
      open={commentEditor.open && !voiceSetupOpen}
      onOpenChange={(open, eventDetails) => {
        if (!open && !settleDraftOnClose(eventDetails.reason)) {
          eventDetails.cancel();
          return;
        }
        commentEditor.onOpenChange(open);
      }}
    >
      {commentTrigger}
      {commentEditor.open ? (
        <PopoverPopup
          // The editor stays mounted while its voice setup dialog replaces the popover.
          keepMounted
          {...composerFloatingLayerProps}
          side={
            pinnedAt || (activeSourceAnchor && !activeSourceAnchor.clickedAt) ? "bottom" : "top"
          }
          align={pinnedAt ? "start" : "end"}
          alignOffset={
            activeSourceAnchor?.clickedAt && !pinnedAt
              ? () => -(saveOffset(commentPopupRef.current)?.x ?? 0)
              : undefined
          }
          sideOffset={
            pinnedAt
              ? 0
              : activeSourceAnchor?.clickedAt
                ? ({ side, positioner }) => {
                    const offset = saveOffset(commentPopupRef.current);
                    if (!offset || side !== "top") return 4;
                    // If the popup would shift sideways, keep the entire row clear of the pointer.
                    const right = resolveCommentAnchorRect(activeSourceAnchor).right + offset.x;
                    return right > view.innerWidth - 8 || right - positioner.width < 8
                      ? 4
                      : -offset.y;
                  }
                : undefined
          }
          anchor={popupAnchor}
          // Moved to the lower edge, it goes up as its text grows, not to the other side.
          collisionAvoidance={pinnedAt ? { side: "shift", align: "shift" } : undefined}
          initialFocus={() => {
            commentFieldRef.current?.focusAtEnd();
            return false;
          }}
          finalFocus={
            commentEditor.onRestoreFocus
              ? () => {
                  const { activeElement, body } = view.document;
                  if (
                    activeElement === body ||
                    (activeElement !== null && commentPopupRef.current?.contains(activeElement))
                  ) {
                    // React drops focus events while it takes the popup away.
                    queueMicrotask(() => commentEditor.onRestoreFocus?.());
                  }
                  return false;
                }
              : undefined
          }
          ref={commentPopupRef}
          className="w-110 max-w-[calc(100vw-2rem)]"
          style={commentSize.style}
          aria-label={gt`Edit citation comment`}
          padding="none"
          variant="bare"
          onPointerDown={(event) => {
            event.stopPropagation();
            if (event.currentTarget.contains(event.target as Node))
              movePopup(event, titleBarHeight, setPinnedAt);
          }}
        >
          <ComposerSurface.Shell className="max-w-none cursor-move touch-none">
            <ComposerSurface.Host className="px-3 py-2 font-(family-name:--font-composer,var(--font-sans)) text-foreground">
              <AssistantCitationCommentEditor
                key={serializeAssistantCitation(citation)}
                citation={citation}
                Field={commentEditor.Field}
                fieldRef={commentFieldRef}
                onResizeStart={(event, text) => {
                  const popup = commentPopupRef.current;
                  if (!popup) return;
                  const { x, y } = popup.getBoundingClientRect();
                  setPinnedAt((pinned) => pinned ?? new DOMRect(x, y));
                  commentSize.drag(event, popup, text);
                }}
                onResizeReset={commentSize.reset}
                editorRef={editorRef}
                speechTarget={commentEditor.speechTarget}
                onVoiceSetupOpenChange={setVoiceSetupOpen}
                onDraftChange={(comment) => {
                  draftCommentRef.current = comment;
                  commentEditor.onDraftChange?.(comment);
                }}
                onSubmit={(comment) => {
                  if (!commentEditor.onSave(comment, newPictures())) return false;
                  commentEditor.onOpenChange(false);
                  return true;
                }}
                {...(commentEditor.onSaveAndSend
                  ? {
                      onSubmitAndSend: (comment: string) => {
                        if (!commentEditor.onSaveAndSend?.(comment, newPictures())) return false;
                        commentEditor.onOpenChange(false);
                        return true;
                      },
                    }
                  : {})}
                onCancel={() => {
                  if (commentEditor.onCancel) {
                    commentEditor.onCancel();
                  } else {
                    commentEditor.onOpenChange(false);
                  }
                }}
              />
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </PopoverPopup>
      ) : null}
    </Popover>
  ) : null;
  if (isPlainLabel) {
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
                {plainLabel}
              </ContextChip>
            }
            label={plainHint}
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
