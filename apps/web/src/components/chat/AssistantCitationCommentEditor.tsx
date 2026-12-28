import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { T, useGT, Var } from "gt-react";
import {
  use,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent,
  type Ref,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { isMacPlatform } from "~/lib/utils";
import type { VoiceInputPersistentDraft } from "~/speech/useEnvironmentSpeechInput";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import {
  type DictatedField,
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";

import { ComposerContextActionsContext } from "../composerContextActions";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { assistantCitationCommentChanged } from "./assistantCitationCommentDismissal";
import { ComposerDictationLevel } from "./ComposerSpeechButton";

/** Lets the popover settle the editor's draft when the popover itself is dismissed. */
export type AssistantCitationCommentEditorHandle = {
  newPictures: () => ReadonlyArray<string>;
  /** False when nothing is being dictated; otherwise `settle` gets the comment once it is transcribed. */
  finish: (settle: (comment: string) => void) => boolean;
  /** Cancels any active dictation when the popover itself is dismissed via Escape. */
  cancelDictation: () => void;
  /** True when the comment has unsaved changes, after asking whether to discard them. */
  confirmDiscard: () => boolean;
};

export interface CitationCommentFieldHandle extends DictatedField {
  readonly focus: () => void;
  readonly focusAtEnd: () => void;
  /** Pictures that joined the message with this comment. */
  readonly newPictures: () => ReadonlyArray<string>;
  /** Files that joined an answer with this comment, whose text does not name them. */
  readonly hasNewFiles: () => boolean;
  /** The comment is not kept, so what joined the message with it leaves. */
  readonly discard: () => void;
}

/** The field comes from the message box, so that a chat without one does not load an editor. */
export interface CitationCommentFieldProps {
  readonly ref: Ref<CitationCommentFieldHandle>;
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly label: string;
  readonly description: string;
  readonly placeholder: string;
  readonly isTooLong: boolean;
  readonly disabled: boolean;
  /** Keys that the text itself has no use for. */
  readonly onKey: (key: string, event: KeyboardEvent, isListItem: boolean) => boolean;
  readonly onFocus: () => void;
  readonly onEdit: () => void;
  readonly onResizeStart: (event: PointerEvent<HTMLElement>, text: HTMLElement) => void;
  readonly onResizeReset: () => void;
}

export type AssistantCitationSpeechTarget = {
  readonly ownerKey: string;
  readonly label?: string | null | undefined;
  readonly persistentDraft?: VoiceInputPersistentDraft | undefined;
};

export function AssistantCitationCommentEditor({
  citation,
  Field,
  fieldRef,
  onResizeStart,
  onResizeReset,
  speechTarget,
  onSubmit,
  onSubmitAndSend,
  onCancel,
  onDraftChange,
  onVoiceSetupOpenChange,
  editorRef,
}: {
  citation: AssistantCitation;
  Field: ComponentType<CitationCommentFieldProps>;
  fieldRef: RefObject<CitationCommentFieldHandle | null>;
  onResizeStart: CitationCommentFieldProps["onResizeStart"];
  onResizeReset: () => void;
  speechTarget?: AssistantCitationSpeechTarget | undefined;
  onSubmit: (comment: string) => boolean;
  onSubmitAndSend?: (comment: string) => boolean;
  onCancel: () => void;
  onDraftChange?: (comment: string) => void;
  onVoiceSetupOpenChange?: (open: boolean) => void;
  editorRef?: Ref<AssistantCitationCommentEditorHandle>;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [comment, setComment] = useState(citation.comment ?? "");
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount state so a queued dictation callback does not dispatch into an editor that already closed during a thread switch
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { environmentId, projectId } = use(ComposerContextActionsContext);
  const updateComment = (text: string) => {
    setComment(text);
    onDraftChange?.(text);
  };
  const speech = useTextFieldSpeech({
    environmentId: environmentId ?? citation.environmentId,
    projectId,
    ownerKey:
      speechTarget?.ownerKey ??
      JSON.stringify([
        "citation",
        environmentId,
        citation.threadId,
        citation.messageId,
        citation.start,
        citation.end,
      ]),
    label: speechTarget?.label,
    persistentDraft: speechTarget?.persistentDraft,
    text: comment,
    field: { ref: fieldRef, areaRef },
    onTextChange: updateComment,
  });
  const setupOpen = speech.setup.open;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the citation popover open while the voice setup dialog owns focus
  useEffect(() => {
    onVoiceSetupOpenChange?.(setupOpen);
    return () => onVoiceSetupOpenChange?.(false);
  }, [onVoiceSetupOpenChange, setupOpen]);
  const confirmDiscard = () => {
    if (
      !assistantCitationCommentChanged(comment, citation.comment) &&
      !fieldRef.current?.hasNewFiles()
    )
      return false;
    flushSync(() => setConfirmingDiscard(true));
    keepEditingRef.current?.focus();
    return true;
  };
  const discard = () => {
    speech.cancel();
    fieldRef.current?.discard();
    onCancel();
  };
  const cancel = () => {
    if (!confirmDiscard()) discard();
  };
  // The field keeps its caret and selection while blurred, so focusing it resumes exactly there.
  const keepEditing = () => {
    flushSync(() => setConfirmingDiscard(false));
    fieldRef.current?.focus();
  };
  useImperativeHandle(editorRef, () => ({
    newPictures: () => fieldRef.current?.newPictures() ?? [],
    finish: (settle) => {
      if (!speech.blocksSubmission || speech.preparing) return false;
      speech.submitAfterDictation((text) => {
        if (mountedRef.current) settle(text);
      });
      return true;
    },
    cancelDictation: () => speech.cancel(),
    confirmDiscard,
  }));
  const commentTooLong = comment.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH;
  const submitDisabled = speech.preparing || (commentTooLong && !speech.blocksSubmission);
  const saveShortcut = "↵";
  const sendShortcut = isMacPlatform(navigator.platform) ? "⌘↵" : "Ctrl+↵";
  const canSend = onSubmitAndSend !== undefined && !commentTooLong;
  const submit = () => {
    speech.submitAfterDictation((text) => {
      if (mountedRef.current && text.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
        onSubmit(text);
      }
    });
  };
  const submitAndSend = () => {
    speech.submitAfterDictation((text) => {
      if (mountedRef.current && text.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
        (onSubmitAndSend ?? onSubmit)(text);
      }
    });
  };

  return (
    <div
      ref={areaRef}
      data-citation-comment-editor="true"
      onKeyDown={(event) => {
        // The window of a picture in the comment has its own keys.
        if (!isElementOfAnyWindow(event.target) || !event.currentTarget.contains(event.target))
          return;
        event.stopPropagation();
        if (event.defaultPrevented) return;
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (confirmingDiscard) keepEditing();
          else if (speech.state.phase !== "idle") speech.cancel();
          else cancel();
        }
      }}
    >
      <TextFieldDictationCover speech={speech} inset="flush">
        <Field
          ref={fieldRef}
          text={comment}
          onChange={updateComment}
          disabled={speech.freezesEditor}
          label={gt`Comment on selected text`}
          description={gt`Enter to save the citation comment; Command/Ctrl+Enter to save and send; Shift+Enter for a new line.`}
          isTooLong={commentTooLong}
          placeholder={speech.state.phase === "idle" ? gt`Add an optional comment...` : ""}
          // Only user input ends the question; dictation focuses the field programmatically when it lands.
          // The focus moves before its button is gone, or the popup would take it.
          onEdit={() => {
            if (confirmingDiscard) keepEditing();
          }}
          // Late dictation refocuses the field; keep the question in control so Enter cannot save it.
          onFocus={() => {
            if (confirmingDiscard) keepEditingRef.current?.focus();
          }}
          onResizeStart={onResizeStart}
          onResizeReset={onResizeReset}
          onKey={(key, event, isListItem) => {
            const sends = event.metaKey || event.ctrlKey;
            if (key !== "Enter" || event.shiftKey || event.altKey || event.isComposing)
              return false;
            if (event.keyCode === 229 || (isListItem && !sends)) return false;
            if (sends) submitAndSend();
            else submit();
            return true;
          }}
        />
      </TextFieldDictationCover>
      {commentTooLong ? (
        <p role="status" className="pt-1 text-xs text-destructive">
          <T>
            Comments can contain up to{" "}
            <Var>{ASSISTANT_CITATION_MAX_COMMENT_LENGTH.toLocaleString(locale)}</Var> characters.
          </T>
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        {confirmingDiscard ? (
          <p role="status" className="me-auto text-xs text-muted-foreground">
            <T>Discard your comment?</T>
          </p>
        ) : null}
        {speech.draftHadText &&
        (speech.state.phase === "recording" || speech.state.phase === "transcribing") ? (
          <ComposerDictationLevel
            ownerKey={speech.ownerKey}
            live={speech.state.phase === "recording"}
            size="compact"
          />
        ) : null}
        <TextFieldSpeechControls speech={speech} />
        {/* Wrap as a pair so the recording pill never pushes Save alone onto a new row under Cancel. */}
        {confirmingDiscard ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="destructive-outline" size="xs" onClick={discard}>
              <T>Discard</T>
            </Button>
            <Button ref={keepEditingRef} size="xs" onClick={keepEditing}>
              <T>Keep editing</T>
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost-muted"
              size="xs"
              // Escape cancels; keep Tab from the comment on Save so Enter cannot discard a new citation.
              tabIndex={-1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={cancel}
            >
              <T>Cancel</T>
            </Button>
            <SharedTooltipTrigger
              disabled={commentTooLong}
              label={gt`Save to composer (${{ shortcut: saveShortcut }})`}
              render={
                <Button
                  size="xs"
                  disabled={submitDisabled}
                  onPointerDown={(event) => event.preventDefault()}
                  data-citation-save=""
                  onClick={submit}
                />
              }
            >
              {commentTooLong ? (
                gt`Shorten comment`
              ) : (
                <>
                  {gt({ context: "verb, saves the comment" })`Save`}
                  {canSend ? (
                    <span
                      aria-hidden="true"
                      className="hidden text-primary-foreground/70 sm:inline"
                    >
                      {saveShortcut}
                    </span>
                  ) : null}
                </>
              )}
            </SharedTooltipTrigger>
            {canSend ? (
              <SharedTooltipTrigger
                label={gt`Save and send (${{ shortcut: sendShortcut }})`}
                render={
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={submitDisabled}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={submitAndSend}
                  />
                }
              >
                {gt({ context: "verb, saves the citation comment and sends the message" })`Send`}
                <span aria-hidden="true" className="hidden text-muted-foreground sm:inline">
                  {sendShortcut}
                </span>
              </SharedTooltipTrigger>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
