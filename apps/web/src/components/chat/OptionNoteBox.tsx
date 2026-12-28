import type { Editor } from "@tiptap/core";
import type { DraftPictureMove } from "@t3tools/client-runtime/composer-editor/draft-pictures";
import type { ComposerHistoryStep } from "@t3tools/client-runtime/composer-editor/undo-grouping";
import { useGT } from "gt-react";
import { createContext, type RefObject, use, useRef, useState } from "react";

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

/** A note whose text the row of buttons, the clip and a drop act on. */
export interface OptionNoteTarget {
  readonly editor: Editor;
  readonly editorRef: RefObject<ComposerPromptEditorHandle | null>;
}

/** What the message box lends a note, whose pictures belong to the answer. */
export interface OptionNoteTools extends Pick<
  ComposerPromptEditorProps,
  "contextRecords" | "richTextEnabled" | "listAssist"
> {
  readonly contextActions: ComposerContextActions;
  readonly onPaste: (
    ...paste: [...Parameters<ComposerPromptEditorProps["onPaste"]>, ComposerPromptEditorHandle]
  ) => void;
  readonly addPicture: (file: File, note: ComposerPromptEditorHandle) => void;
  /** The pictures of the text `before` go and come back with their labels. */
  readonly onTextChange: (
    before: string,
    after: string,
    contextIds: ReadonlyArray<string>,
    history: ComposerHistoryStep | undefined,
  ) => void;
  readonly onMovePictures: (move: DraftPictureMove, note: string) => void;
  readonly onFocus: (note: OptionNoteTarget) => void;
  readonly onClose: (note: OptionNoteTarget) => void;
}

export const OptionNoteToolsContext = createContext<OptionNoteTools | null>(null);

export const isOptionNote = (target: EventTarget | null) =>
  target instanceof Element && target.closest("[data-option-note]") !== null;

/** The user's words and pictures on one option. Empty again and left, it is gone. */
export function OptionNoteBox({
  option,
  text,
  focus,
  disabled,
  onChange,
  onLeave,
  onDone,
}: {
  option: string;
  text: string;
  focus: boolean;
  disabled: boolean;
  onChange: (text: string) => void;
  onLeave: () => void;
  onDone: () => void;
}) {
  const gt = useGT();
  const tools = use(OptionNoteToolsContext);
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const noteRef = useRef<OptionNoteTarget | null>(null);
  const [cursor, setCursor] = useState(text.length);
  const onEditor = useStableCallback((editor: Editor | null) => {
    if (noteRef.current) tools?.onClose(noteRef.current);
    noteRef.current = editor && { editor, editorRef };
    if (editor && focus) editorRef.current?.focusAtEnd();
  });
  const onPaste = useStableCallback(
    (...[event, readClipboard]: Parameters<ComposerPromptEditorProps["onPaste"]>) => {
      if (editorRef.current) tools?.onPaste(event, readClipboard, editorRef.current);
    },
  );
  const onKey = useStableCallback((key: string, event: KeyboardEvent, isListItem = false) => {
    if (event.isComposing) return false;
    const isDone = key === "Enter" && !event.shiftKey && !isListItem;
    if (!isDone && (key !== "Escape" || text !== "")) return false;
    onLeave();
    onDone();
    return true;
  });
  if (tools === null) return null;
  return (
    <TextareaFrame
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
            if (editorRef.current) tools.addPicture(file, editorRef.current);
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
          skills={[]}
          disabled={disabled}
          placeholder=""
          containerClassName="w-full px-2.5 py-1"
          className="max-h-64 min-h-0"
          onChange={(next, nextCursor, _expanded, _mention, contextIds, textChanged, history) => {
            setCursor(nextCursor);
            if (!textChanged) return;
            onChange(next);
            tools.onTextChange(text, next, contextIds, history);
          }}
          onCitationDraftSave={(_replaced, saved) => onChange(saved)}
          onMovePictures={(move) => tools.onMovePictures(move, text)}
          onCommandKeyDown={onKey}
          onPaste={onPaste}
        />
      </ComposerContextActionsContext>
    </TextareaFrame>
  );
}
