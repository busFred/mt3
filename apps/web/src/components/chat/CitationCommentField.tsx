import type { Editor } from "@tiptap/core";
import { collectComposerPromptInlineTokens } from "@t3tools/client-runtime/composer-editor/mentions";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { restoreTrailingTokenSpace } from "@t3tools/shared/composerInlineTokens";
import { use, useImperativeHandle, useRef, useState } from "react";

import { collapseExpandedComposerCursor } from "../../composer-logic";
import { useClientSettings } from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { ComposerContextActionsContext } from "../composerContextActions";
import type { ComposerDraftContextRecords } from "../composerContextPresentation";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
  type ComposerPromptEditorProps,
} from "../ComposerPromptEditorTiptap";
import { TextareaFrame } from "../ui/textarea";
import type { CitationCommentFieldProps } from "./AssistantCitationCommentEditor";
import { ComposerFormatBar } from "./ComposerFormatBar";
import {
  type OptionNoteTarget,
  type OptionNoteTools,
  OptionNoteToolsContext,
} from "./OptionNoteBox";
import { type NoteMentions, useNoteMentions } from "./useNoteMentions";

const NO_RECORDS: ComposerDraftContextRecords = new Map();

/** The text of a comment on a quote: the message box's editor in small, with its tools on top. */
export function CitationCommentField(props: CitationCommentFieldProps) {
  const tools = use(OptionNoteToolsContext);
  const Shown = tools ? FieldWithMentions : PlainField;
  return <Shown {...props} />;
}

function PlainField(props: CitationCommentFieldProps) {
  return <Field {...props} content={useFieldContent(props)} tools={null} mentions={null} />;
}

function FieldWithMentions(props: CitationCommentFieldProps) {
  const tools = use(OptionNoteToolsContext)!;
  const content = useFieldContent(props);
  const mentions = useNoteMentions({
    tools: tools.mentions,
    text: content.text,
    anchorRef: content.frameRef,
    apply: content.set,
    focus: () => content.editorRef.current?.focus(),
  });
  return <Field {...props} content={content} tools={tools} mentions={mentions} />;
}

function useFieldContent({ text: given, onChange }: CitationCommentFieldProps) {
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  // A stored comment ends without the space that keeps a chip at its end a chip.
  const [opened] = useState(() => ({
    given,
    text: restoreTrailingTokenSpace(given, collectComposerPromptInlineTokens),
  }));
  const text = given === opened.given ? opened.text : given;
  const [cursor, setCursor] = useState(() => collapseExpandedComposerCursor(text, text.length));
  return {
    text,
    cursor,
    setCursor,
    editorRef,
    frameRef,
    set: (next: string, expandedCursor: number) => {
      const nextCursor = collapseExpandedComposerCursor(next, expandedCursor);
      setCursor(nextCursor);
      onChange(next);
      frameRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() =>
        editorRef.current?.focusAt(nextCursor),
      );
    },
  };
}

function Field({
  ref,
  onChange,
  label,
  description,
  placeholder,
  isTooLong,
  disabled,
  onKey,
  onFocus,
  onEdit,
  onResizeStart,
  onResizeReset,
  content,
  tools,
  mentions,
}: CitationCommentFieldProps & {
  content: ReturnType<typeof useFieldContent>;
  tools: OptionNoteTools | null;
  mentions: NoteMentions | null;
}) {
  const { text, cursor, setCursor, editorRef, frameRef } = content;
  const actions = use(ComposerContextActionsContext);
  const richTextEnabled = useClientSettings((settings) => settings.composerRichTextEnabled);
  const listAssist = useClientSettings((settings) => settings.composerListAssist);
  const showsBar = useClientSettings(
    (settings) => settings.composerRichTextEnabled && settings.composerFormattingButtons,
  );
  const [editor, setEditor] = useState<Editor | null>(null);
  const targetRef = useRef<OptionNoteTarget | null>(null);
  const focusWhenReadyRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Pictures that joined the message while this was open, and the files of an answer. */
  const newPicturesRef = useRef(new Set<string>());

  const focusAtEnd = (current: Editor) => {
    current.view.focus();
    current.view.dom.scrollTop = current.view.dom.scrollHeight;
  };
  const onEditor = useStableCallback((next: Editor | null) => {
    if (targetRef.current) tools?.onClose(targetRef.current);
    targetRef.current = next && { editor: next, editorRef, ownBar: true };
    setEditor(next);
    if (!next || !focusWhenReadyRef.current) return;
    focusWhenReadyRef.current = false;
    focusAtEnd(next);
  });
  useImperativeHandle(ref, () => ({
    // Keeps what is marked.
    focus: () => editor?.view.focus(),
    focusAtEnd: () => {
      if (editor) focusAtEnd(editor);
      else focusWhenReadyRef.current = true;
    },
    read: () => ({
      text: editorRef.current?.readSnapshot().value ?? text,
      selection: editorRef.current?.readSelectionRange() ?? {
        start: text.length,
        end: text.length,
      },
    }),
    write: (next, selection) => {
      editorRef.current?.requestSelectionRange(next, selection);
      content.set(next, selection.end);
    },
    newPictures: () => [...newPicturesRef.current],
    hasNewFiles: () => [...newPicturesRef.current].some((id) => id.startsWith("file_")),
    discard: () => tools?.onDiscard([...newPicturesRef.current]),
  }));

  const onPaste = useStableCallback(
    (...[event, readClipboard]: Parameters<ComposerPromptEditorProps["onPaste"]>) => {
      if (editorRef.current) tools?.onPaste(event, readClipboard, editorRef.current);
    },
  );
  const onCommandKey = useStableCallback(
    (key: string, event: KeyboardEvent, isListItem: boolean = false) =>
      mentions?.onKey(key, event) || onKey(key, event, isListItem),
  );
  const addFiles = (files: Iterable<File>) => {
    if (editorRef.current) tools?.addFiles([...files], editorRef.current);
  };

  return (
    <ComposerContextActionsContext
      value={{
        ...actions,
        ...tools?.contextActions,
        replacePicture: (file) => addFiles([file]),
      }}
    >
      {showsBar ? (
        <div className="-mx-3 -mt-2 mb-2">
          <ComposerFormatBar
            editor={editor}
            editorRef={editorRef}
            attach={tools ? { onOpenPicker: () => fileInputRef.current?.click() } : null}
            disabled={disabled}
            answer={null}
          />
        </div>
      ) : null}
      <TextareaFrame
        ref={frameRef}
        data-comment-text=""
        className="cursor-auto touch-auto"
        onPointerDown={onEdit}
        onFocus={() => {
          if (targetRef.current) tools?.onFocus(targetRef.current);
          onFocus();
        }}
        onPaste={(event) => event.stopPropagation()}
        onDragOver={(event) => {
          if (tools && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDropCapture={(event) => {
          if (!tools || disabled || event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          event.stopPropagation();
          addFiles(event.dataTransfer.files);
        }}
      >
        <div
          role="group"
          aria-description={description}
          aria-invalid={isTooLong}
          className="w-full min-w-0"
        >
          <ComposerPromptEditorTiptap
            editorRef={editorRef}
            testId="citation-comment-editor"
            ariaLabel={label}
            value={text}
            cursor={cursor}
            richTextEnabled={richTextEnabled}
            listAssist={listAssist}
            onEditor={onEditor}
            contextRecords={tools?.contextRecords ?? NO_RECORDS}
            buildContextClipboardFragment={tools?.buildContextClipboardFragment}
            importContextFragment={tools?.importContextFragment}
            movesPastedFiles={tools?.isAnswer}
            {...mentions?.listProps}
            isPathQueryActive={() => mentions?.isOpen ?? false}
            skills={[]}
            disabled={disabled}
            placeholder={placeholder}
            containerClassName="w-full min-w-0 px-2.5 py-1.5"
            className="max-h-(--comment-height,10rem) min-h-(--comment-height,3rem)"
            onChange={(next, nextCursor, expanded, inToken, contextIds, edited, history) => {
              setCursor(nextCursor);
              mentions?.follow(next, expanded, edited, inToken);
              if (!edited) return;
              onEdit();
              // A quote cannot hold another one.
              const own = next.includes("](t3-citation:")
                ? assistantCitationsToPlainText(next)
                : next;
              if (own !== next) setCursor(collapseExpandedComposerCursor(own, own.length));
              onChange(own);
              tools?.onTextChange(text, own, contextIds, history);
            }}
            onCitationDraftSave={(_replaced, saved) => onChange(saved)}
            onMovePictures={(move) => {
              for (const id of move.pictureIds) {
                if (move.joins) newPicturesRef.current.add(id);
                else newPicturesRef.current.delete(id);
              }
              tools?.onMovePictures(move, { leavesComment: true });
            }}
            onCommandKeyDown={onCommandKey}
            onPaste={onPaste}
          />
        </div>
        <div
          aria-hidden
          data-comment-resize=""
          className="absolute right-0 bottom-0 z-10 size-4 cursor-nwse-resize touch-none text-foreground/55"
          onPointerDown={(event) => {
            event.stopPropagation();
            if (editor) onResizeStart(event, editor.view.dom);
          }}
          onDoubleClick={onResizeReset}
        >
          <svg viewBox="0 0 10 10" className="absolute right-0.5 bottom-0.5 size-2.5">
            <path d="M9 1 1 9M9 5 5 9" stroke="currentColor" />
          </svg>
        </div>
      </TextareaFrame>
      {mentions?.menu}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          event.currentTarget.value = "";
          addFiles(files);
        }}
      />
    </ComposerContextActionsContext>
  );
}
