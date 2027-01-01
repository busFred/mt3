import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH } from "@t3tools/contracts/assistantCitations";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AssistantTextSelector } from "@t3tools/shared/assistantCitations";
import { useEffect, useEffectEvent, useRef } from "react";

import { saveOpenTextOnLeave } from "~/composerDraftStore";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { CitationCommentField } from "./CitationCommentField";
import { CitationCommentPopover } from "./CitationCommentPopover";

/** The comment on a new citation whose message box is not open. */
export default function NewCitationComment({
  identity,
  anchor,
  selector,
  environmentId,
  onKeep,
  onCancel,
}: {
  readonly identity: string;
  readonly anchor: AssistantCitationSourceAnchor;
  readonly selector: AssistantTextSelector | undefined;
  readonly environmentId: EnvironmentId;
  readonly onKeep: (comment: string, focus: boolean) => void;
  readonly onCancel: () => void;
}) {
  const commentRef = useRef("");
  const isSettledRef = useRef(false);
  const isMountedRef = useRef(false);
  const keep = useEffectEvent((focus: boolean) => {
    if (isSettledRef.current) return;
    isSettledRef.current = true;
    onKeep(commentRef.current, focus);
  });
  const keepOnLeave = useEffectEvent(() => {
    if (commentRef.current.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) return false;
    keep(false);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the citation and its words when the page reloads or the app restarts
  useEffect(() => saveOpenTextOnLeave(() => keepOnLeave()), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the citation and its words when the source closes under the box
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      queueMicrotask(() => {
        if (!isMountedRef.current) keep(false);
      });
    };
  }, []);
  return (
    <CitationCommentPopover
      identity={identity}
      comment={undefined}
      environmentId={environmentId}
      selector={selector ?? null}
      sourceAnchor={anchor}
      Field={CitationCommentField}
      open
      onDraftChange={(comment) => {
        commentRef.current = comment;
      }}
      onSave={(comment) => {
        commentRef.current = comment;
        return true;
      }}
      onCancel={() => {
        isSettledRef.current = true;
        onCancel();
      }}
      onOpenChange={(open) => {
        if (open || isSettledRef.current) return;
        isSettledRef.current = true;
        onKeep(commentRef.current, true);
      }}
    />
  );
}
