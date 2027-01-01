import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AssistantTextSelector } from "@t3tools/shared/assistantCitations";
import { lazy, Suspense, useState } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { type ReviewCommentContext, withReviewCommentText } from "~/reviewCommentContext";

// It has a small message box in it, which a source alone does not load.
const NewCitationComment = lazy(() => import("./NewCitationComment"));

interface NewCitation {
  readonly citation: ReviewCommentContext;
  readonly anchor: AssistantCitationSourceAnchor;
  readonly selector: AssistantTextSelector | undefined;
}

/**
 * Cites words of a file or an update page, with the box for the comment open at the words. The
 * message box opens it, with all it offers. Without one the box stands in `commentBox`, and the
 * citation joins the draft when it closes.
 */
export function useCiteWithComment({
  draftTarget,
  environmentId,
  isOverMessage = false,
  onKept,
}: {
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly environmentId: EnvironmentId;
  /** The source is a window over the message box, which would close on a click into another popup. */
  readonly isOverMessage?: boolean;
  /** The box closed and the citation is in the message. */
  readonly onKept?: (() => void) | undefined;
}) {
  const citeWithComment = useComposerDraftStore((store) => store.citeWithComment);
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const updateReviewComment = useComposerDraftStore((store) => store.updateReviewComment);
  const [held, setHeld] = useState<NewCitation | null>(null);
  return {
    cite: (
      citation: ReviewCommentContext,
      anchor: AssistantCitationSourceAnchor,
      selector?: AssistantTextSelector,
    ) => {
      if (!isOverMessage && citeWithComment(draftTarget, citation, { anchor, onKept })) return;
      setHeld({ citation, anchor, selector });
    },
    /** What is known only later about the same words. Its comment stays. */
    replace: (citation: ReviewCommentContext) => {
      setHeld((now) => (now?.citation.id === citation.id ? { ...now, citation } : now));
      updateReviewComment(draftTarget, citation.id, ({ text }) =>
        withReviewCommentText(citation, text),
      );
    },
    commentBox: held && (
      <Suspense fallback={null}>
        <NewCitationComment
          key={held.citation.id}
          identity={held.citation.id}
          anchor={held.anchor}
          selector={held.selector}
          environmentId={environmentId}
          onKeep={(comment, focus) => {
            setHeld((now) => (now === held ? null : now));
            addReviewComment(draftTarget, withReviewCommentText(held.citation, comment), { focus });
            onKept?.();
          }}
          onCancel={() => setHeld(null)}
        />
      </Suspense>
    ),
  };
}
