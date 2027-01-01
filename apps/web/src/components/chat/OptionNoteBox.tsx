import type { Editor } from "@tiptap/core";
import type { DraftPictureMove } from "@t3tools/client-runtime/composer-editor/draft-pictures";
import type { ComposerHistoryStep } from "@t3tools/client-runtime/composer-editor/undo-grouping";
import { useGT } from "gt-react";
import { createContext, type RefObject, use, useRef, useState } from "react";

import { collapseExpandedComposerCursor } from "../../composer-logic";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  ComposerContextActionsContext,
  type ComposerContextActions,
} from "../composerContextActions";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
  type ComposerPromptEditorProps,
} from "../ComposerPromptEditorTiptap";
import { TextareaFrame } from "../ui/textarea";
import { type NoteMentionTools, useNoteMentions } from "./useNoteMentions";

/** A note whose text the row of buttons, the clip and a drop act on. */
export interface OptionNoteTarget {
  readonly editor: Editor;
  readonly editorRef: RefObject<ComposerPromptEditorHandle | null>;
  /** A comment on a quote has its own row of buttons, and stands in no draft until it is saved. */
  readonly ownBar?: boolean;
}

/** The text of a message that is changing, for asking what the rest of the message names. */
export interface ChangingText {
  /** The message or answer as it is after the change. */
  readonly text?: string;
  /** A note on an option as it was before the change. It does not count. */
  readonly note?: string;
  /** The open comment does not count. */
  readonly leavesComment?: boolean;
}

export interface NewPictureInWords {
  readonly contextId: string;
  readonly words: string;
  /** False for a picture that the message already had. */
  readonly isNew: boolean;
}

/** What the message box lends a note, whose pictures belong to the answer. */
export interface OptionNoteTools extends Pick<
  ComposerPromptEditorProps,
  | "contextRecords"
  | "richTextEnabled"
  | "listAssist"
  | "buildContextClipboardFragment"
  | "importContextFragment"
> {
  readonly mentions: NoteMentionTools;
  readonly contextActions: ComposerContextActions;
  /** The message box holds an answer, whose files need no label. */
  readonly isAnswer: boolean;
  readonly onPaste: (
    ...paste: [...Parameters<ComposerPromptEditorProps["onPaste"]>, ComposerPromptEditorHandle]
  ) => void;
  readonly addFiles: (files: File[], note: ComposerPromptEditorHandle) => void;
  /** Adds pictures without a label. `insert` gets the words that name them, before this returns. */
  readonly nameNewPictures: (
    files: File[],
    insert: (named: ReadonlyArray<NewPictureInWords>) => void,
  ) => void;
  /** The pictures of the text `before` go and come back with their labels. */
  readonly onTextChange: (
    before: string,
    after: string,
    contextIds: ReadonlyArray<string>,
    history: ComposerHistoryStep | undefined,
  ) => void;
  readonly onMovePictures: (move: DraftPictureMove, from?: ChangingText) => void;
  /** The open comment is thrown away, and what joined the message with it. */
  readonly onDiscard: (newPictureIds: ReadonlyArray<string>) => void;
  readonly onFocus: (note: OptionNoteTarget) => void;
  readonly onClose: (note: OptionNoteTarget) => void;
}

export const OptionNoteToolsContext = createContext<OptionNoteTools | null>(null);

export const isOptionNote = (target: EventTarget | null) =>
  target instanceof Element && target.closest("[data-option-note]") !== null;

/** The user's words and pictures on one option. Empty again and left, it is gone. */
export function OptionNoteBox(props: OptionNoteBoxProps) {
  const tools = use(OptionNoteToolsContext);
  return tools ? <OptionNote {...props} tools={tools} /> : null;
}

interface OptionNoteBoxProps {
  option: string;
  text: string;
  focus: boolean;
  disabled: boolean;
  onChange: (text: string) => void;
  onLeave: () => void;
  onDone: () => void;
}

function OptionNote({
  option,
  text,
  focus,
  disabled,
  onChange,
  onLeave,
  onDone,
  tools,
}: OptionNoteBoxProps & { tools: OptionNoteTools }) {
  const gt = useGT();
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<OptionNoteTarget | null>(null);
  const [cursor, setCursor] = useState(text.length);
  const onEditor = useStableCallback((editor: Editor | null) => {
    if (noteRef.current) tools.onClose(noteRef.current);
    noteRef.current = editor && { editor, editorRef };
    if (editor && focus) editorRef.current?.focusAtEnd();
  });
  const onPaste = useStableCallback(
    (...[event, readClipboard]: Parameters<ComposerPromptEditorProps["onPaste"]>) => {
      if (editorRef.current) tools.onPaste(event, readClipboard, editorRef.current);
    },
  );
  const mentions = useNoteMentions({
    tools: tools.mentions,
    text,
    anchorRef: frameRef,
    apply: (next, expandedCursor) => {
      const nextCursor = collapseExpandedComposerCursor(next, expandedCursor);
      setCursor(nextCursor);
      onChange(next);
      frameRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() =>
        editorRef.current?.focusAt(nextCursor),
      );
    },
    focus: () => editorRef.current?.focus(),
  });
  const onKey = useStableCallback((key: string, event: KeyboardEvent, isListItem = false) => {
    if (event.isComposing) return false;
    if (mentions.onKey(key, event)) return true;
    const isDone = key === "Enter" && !event.shiftKey && !isListItem;
    if (!isDone && (key !== "Escape" || text !== "")) return false;
    onLeave();
    onDone();
    return true;
  });
  return (
    <TextareaFrame
      ref={frameRef}
      data-option-note=""
      className="mb-1.5 ms-9 w-[calc(100%---spacing(9))] sm:ms-8 sm:w-[calc(100%---spacing(8))]"
      onFocus={() => {
        if (noteRef.current) tools.onFocus(noteRef.current);
      }}
      onBlur={(event) => {
        // The window lost the keyboard, such as to a file window, and not the note.
        if (event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement)) return;
        onLeave();
      }}
      onPaste={(event) => event.stopPropagation()}
    >
      <ComposerContextActionsContext
        value={{
          ...tools.contextActions,
          replacePicture: (file) => {
            if (editorRef.current) tools.addFiles([file], editorRef.current);
          },
        }}
      >
        <ComposerPromptEditorTiptap
          editorRef={editorRef}
          testId="option-note-editor"
          ariaLabel={gt`Note on ${{ option }}`}
          value={text}
          cursor={cursor}
          richTextEnabled={tools.richTextEnabled ?? false}
          listAssist={tools.listAssist ?? true}
          onEditor={onEditor}
          contextRecords={tools.contextRecords}
          {...mentions.listProps}
          isPathQueryActive={() => mentions.isOpen}
          skills={[]}
          disabled={disabled}
          placeholder=""
          containerClassName="w-full px-2.5 py-1"
          className="max-h-64 min-h-0"
          onChange={(next, nextCursor, expanded, inToken, contextIds, textChanged, history) => {
            setCursor(nextCursor);
            mentions.follow(next, expanded, textChanged, inToken);
            if (!textChanged) return;
            onChange(next);
            tools.onTextChange(text, next, contextIds, history);
          }}
          onCitationDraftSave={(_replaced, saved) => onChange(saved)}
          onMovePictures={(move) => tools.onMovePictures(move, { note: text })}
          onCommandKeyDown={onKey}
          onPaste={onPaste}
        />
        {mentions.menu}
      </ComposerContextActionsContext>
    </TextareaFrame>
  );
}
