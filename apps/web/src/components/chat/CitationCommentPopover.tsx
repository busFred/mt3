import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { MessageCircleIcon, QuoteIcon } from "lucide-react";
import {
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentType,
  type MouseEventHandler,
  type ReactElement,
  type ReactNode,
} from "react";

import type {
  AssistantCitationSourceAnchor,
  AssistantTextSelector,
} from "~/lib/assistantTextSelection";
import { textDirection } from "~/textDirection";
import { OwnerWindowContext, useOwnerWindow } from "../../lib/ownerWindow";
import { useNativeTitlebarHeight } from "../../lib/windowControlsOverlay";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { PortalContainerContext } from "../ui/portal-container";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  AssistantCitationCommentEditor,
  type AssistantCitationCommentEditorHandle,
  type AssistantCitationSpeechTarget,
  type CitationCommentFieldHandle,
  type CitationCommentFieldProps,
} from "./AssistantCitationCommentEditor";
import { resolveAssistantCitationCommentDismissal } from "./assistantCitationCommentDismissal";
import { observeAssistantCitationCommentSource } from "./AssistantCitationSource";
import { useCitationCommentSize } from "./citationCommentSize";
import { composerFloatingLayerProps } from "./composerEventScope";
import { ComposerSurface } from "./ComposerSurface";
import { movePopup } from "./movePopup";

/** What the box of a comment gives back to the message that holds the citation. */
export interface CitationCommentControls {
  Field: ComponentType<CitationCommentFieldProps>;
  open: boolean;
  /** The cited words of a new citation. Without them the box opens at its label. */
  sourceAnchor?: AssistantCitationSourceAnchor | undefined;
  speechTarget?: AssistantCitationSpeechTarget | undefined;
  onOpenChange: (open: boolean) => void;
  onCancel?: () => void;
  /** `newPictures` joined the message with this comment. */
  onSave: (comment: string, newPictures: ReadonlyArray<string>) => boolean;
  onSaveAndSend?: (comment: string, newPictures: ReadonlyArray<string>) => boolean;
  onDraftChange?: (comment: string) => void;
  onRestoreFocus?: () => void;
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

/**
 * The box for the comment on a citation, the same for every source. `children` is its label in the
 * message. When the cited words go out of sight, the box goes to the label or stays where it is.
 */
export function CitationCommentPopover({
  identity,
  comment: savedComment,
  environmentId,
  selector = null,
  findSource,
  children,
  Field,
  open: commentOpen,
  sourceAnchor,
  speechTarget,
  onOpenChange,
  onCancel,
  onSave,
  onSaveAndSend,
  onDraftChange,
  onRestoreFocus,
}: CitationCommentControls & {
  identity: string;
  comment: string | undefined;
  environmentId: EnvironmentId;
  /** Finds the cited words again when their source is drawn anew. */
  selector?: AssistantTextSelector | null;
  /** The words of a citation that is opened from its label, where they are in sight. */
  findSource?: (document: Document) => AssistantCitationSourceAnchor | null;
  children?: ReactNode;
}) {
  const gt = useGT();
  const ownView = useOwnerWindow();
  const ownContainer = use(PortalContainerContext);
  // The words can stand in another window than the message. The box belongs beside them.
  const view = sourceAnchor?.source.ownerDocument.defaultView ?? ownView;
  const commentFieldRef = useRef<CitationCommentFieldHandle>(null);
  const commentPopupRef = useRef<HTMLDivElement>(null);
  const draftCommentRef = useRef<string | null>(null);
  const editorRef = useRef<AssistantCitationCommentEditorHandle>(null);
  const [voiceSetupOpen, setVoiceSetupOpen] = useState(false);
  const [unavailableSourceAnchor, setUnavailableSourceAnchor] =
    useState<AssistantCitationSourceAnchor | null>(null);
  // Where the user moved the popup. While its corner is pulled it stays put too, or it would grow
  // away from the pointer.
  const [pinnedAt, setPinnedAt] = useState<DOMRect | null>(null);
  if (!commentOpen && pinnedAt) setPinnedAt(null);
  const titleBarHeight = useNativeTitlebarHeight();
  const commentSize = useCitationCommentSize();
  const newPictures = () => editorRef.current?.newPictures() ?? [];
  const activeSourceAnchor = sourceAnchor === unavailableSourceAnchor ? undefined : sourceAnchor;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the uncommitted comment draft held in a ref once the parent closes the comment editor
  useEffect(() => {
    if (!commentOpen) draftCommentRef.current = null;
  }, [commentOpen]);
  const settleDraft = (reason: string): boolean => {
    const dismissal = resolveAssistantCitationCommentDismissal({
      reason,
      draft: draftCommentRef.current,
      savedComment,
    });
    if (dismissal.kind === "keep-open") return false;
    const joined = newPictures();
    if (dismissal.kind === "close" && joined.length === 0) return true;
    return onSave(dismissal.kind === "commit" ? dismissal.comment : (savedComment ?? ""), joined);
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
      if (settleDraft(reason)) onOpenChange(false);
    });
    return !finishing && settleDraft(reason);
  };
  const pin = () => {
    const popup = commentPopupRef.current;
    if (!popup) return;
    const { x, y } = popup.getBoundingClientRect();
    setPinnedAt((pinned) => pinned ?? new DOMRect(x, y));
  };
  // The timeline virtualizes rows, so a vanished source is routine; the user may still be typing.
  const onSourceUnavailable = useEffectEvent((isPlaced = true) => {
    if (!sourceAnchor) return;
    // Only beside the cited chat is the label sure to be in sight.
    if (!children || view !== ownView || !sourceAnchor.source.closest("[data-timeline-root]")) {
      const { x, y } = sourceAnchor.viewport.getBoundingClientRect();
      if (isPlaced) pin();
      else setPinnedAt(new DOMRect(x + 16, y + 16));
    }
    setUnavailableSourceAnchor(sourceAnchor);
  });
  const observeSource = useEffectEvent(() => {
    const anchor = sourceAnchor ?? findSource?.(view.document);
    if (!anchor) return;
    return observeAssistantCitationCommentSource({
      anchor,
      citation: selector,
      onUnavailable: () => onSourceUnavailable(),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the cited DOM source while the comment editor is open and reacts when it disappears
  useEffect(() => {
    if (!commentOpen || (sourceAnchor && sourceAnchor === unavailableSourceAnchor)) return;
    const stopObserving = observeSource();
    if (!sourceAnchor) return stopObserving;
    // Base UI hides the popup once its anchor scrolls out of view, leaving focus in an unseen editor.
    const { viewport } = sourceAnchor;
    let isPlaced = false;
    const checkInView = () => {
      const rect = resolveCommentAnchorRect(sourceAnchor);
      const bounds = viewport.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) onSourceUnavailable(isPlaced);
    };
    checkInView();
    isPlaced = true;
    viewport.addEventListener("scroll", checkInView, { capture: true, passive: true });
    return () => {
      viewport.removeEventListener("scroll", checkInView, { capture: true });
      stopObserving?.();
    };
  }, [commentOpen, sourceAnchor, unavailableSourceAnchor]);
  const closeWithWindow = useEffectEvent(() => {
    if (settleDraft("window-closed")) onOpenChange(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the words typed in another window when that window closes
  useEffect(() => {
    if (!commentOpen || view === ownView) return;
    const close = () => closeWithWindow();
    view.addEventListener("pagehide", close);
    return () => view.removeEventListener("pagehide", close);
  }, [commentOpen, view, ownView]);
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
  return (
    <Popover
      open={commentOpen && !voiceSetupOpen}
      onOpenChange={(open, eventDetails) => {
        if (!open && !settleDraftOnClose(eventDetails.reason)) {
          eventDetails.cancel();
          return;
        }
        onOpenChange(open);
      }}
    >
      {children}
      {commentOpen ? (
        <OwnerWindowContext value={view}>
          <PortalContainerContext value={view === ownView ? ownContainer : view.document.body}>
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
                onRestoreFocus
                  ? () => {
                      const { activeElement, body } = view.document;
                      if (
                        activeElement === body ||
                        (activeElement !== null && commentPopupRef.current?.contains(activeElement))
                      ) {
                        // React drops focus events while it takes the popup away.
                        queueMicrotask(() => onRestoreFocus());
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
                    key={identity}
                    savedComment={savedComment}
                    environmentId={environmentId}
                    Field={Field}
                    fieldRef={commentFieldRef}
                    onResizeStart={(event, text) => {
                      const popup = commentPopupRef.current;
                      if (!popup) return;
                      pin();
                      commentSize.drag(event, popup, text);
                    }}
                    onResizeReset={commentSize.reset}
                    editorRef={editorRef}
                    speechTarget={speechTarget ?? { ownerKey: `citation:${identity}` }}
                    onVoiceSetupOpenChange={setVoiceSetupOpen}
                    onDraftChange={(comment) => {
                      draftCommentRef.current = comment;
                      onDraftChange?.(comment);
                    }}
                    onSubmit={(comment) => {
                      if (!onSave(comment, newPictures())) return false;
                      onOpenChange(false);
                      return true;
                    }}
                    {...(onSaveAndSend
                      ? {
                          onSubmitAndSend: (comment: string) => {
                            if (!onSaveAndSend(comment, newPictures())) return false;
                            onOpenChange(false);
                            return true;
                          },
                        }
                      : {})}
                    onCancel={() => {
                      if (onCancel) onCancel();
                      else onOpenChange(false);
                    }}
                  />
                </ComposerSurface.Host>
              </ComposerSurface.Shell>
            </PopoverPopup>
          </PortalContainerContext>
        </OwnerWindowContext>
      ) : null}
    </Popover>
  );
}

/** The label of cited words in the message box of the VS Code-like layout. */
export function citationLabelParts({
  label,
  words,
  comment,
}: {
  label: string;
  /** All of the cited words, for the hint. */
  words: string;
  /** As people read it: without links and marks. */
  comment: string;
}) {
  return {
    content: (
      <>
        {comment ? <MessageCircleIcon aria-hidden="true" /> : <QuoteIcon aria-hidden="true" />}
        <ContextChipLabel dir={textDirection(label)}>{label}</ContextChipLabel>
      </>
    ),
    hint: (
      <>
        <span className="line-clamp-6 whitespace-pre-wrap">{`“${words}”`}</span>
        {comment ? (
          <span className="mt-1 line-clamp-6" dir={textDirection(comment)}>
            {comment}
          </span>
        ) : null}
      </>
    ),
  };
}

/** Opens the box of its comment on a click, and the source on Ctrl+click or Cmd+click. */
export function CitationCommentLabel({
  commentOpen,
  openSource,
  onAuxClick,
  ...cited
}: Parameters<typeof citationLabelParts>[0] & {
  commentOpen: boolean;
  openSource: () => void;
  onAuxClick?: MouseEventHandler | undefined;
}): ReactElement {
  const gt = useGT();
  const { label, comment } = cited;
  const { content, hint } = citationLabelParts(cited);
  return (
    <SharedTooltipTrigger
      render={
        <PopoverTrigger
          aria-label={
            comment
              ? gt`Edit citation comment, ${{ label }}`
              : gt`Add comment to citation, ${{ label }}`
          }
          data-citation-comment-trigger="true"
          onMouseDown={(event) => {
            // The second press of a double click would take the focus from the comment again, and
            // a middle press would start the browser's autoscroll.
            if (event.detail > 1 || event.button === 1) event.preventDefault();
          }}
          onClick={(event) => {
            const opensSource = event.metaKey || event.ctrlKey;
            // The second click of a double click would close what the first one opened.
            if (opensSource || event.detail > 1) event.preventBaseUIHandler();
            if (opensSource) openSource();
          }}
          onAuxClick={onAuxClick}
          render={<ContextChip kind="review-comment" render={<button type="button" />} />}
        >
          {content}
        </PopoverTrigger>
      }
      label={hint}
      disabled={commentOpen}
    />
  );
}
