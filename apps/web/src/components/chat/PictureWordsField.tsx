import { PICTURE_WORDS_MAX_CHARS } from "@t3tools/shared/composerContextReferences";
import { type ClipboardEvent, type KeyboardEvent, type RefObject, use } from "react";

import { Textarea } from "../ui/textarea";
import { shownWords, WordsCount, wordsThatFit } from "./LabelWords";
import { type OptionNoteTools, OptionNoteToolsContext } from "./OptionNoteBox";
import { type NoteMentions, useNoteMentions } from "./useNoteMentions";

interface PictureWordsFieldProps {
  id: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  words: string;
  onChange: (words: string) => void;
  /** Pasted here, so they belong to the message and the words only name them. */
  onNewPictures: (
    contextIds: ReadonlyArray<string>,
    movePictures: OptionNoteTools["onMovePictures"],
  ) => void;
  onSave: () => void;
}

/**
 * The words of a picture. They are the label of a link, which holds one line of plain text, so
 * what the @ list or a paste adds becomes words too.
 */
export function PictureWordsField(props: PictureWordsFieldProps) {
  const tools = use(OptionNoteToolsContext);
  return tools ? (
    <FieldWithMentions {...props} tools={tools} />
  ) : (
    <Field {...props} mentions={null} />
  );
}

function FieldWithMentions({
  tools,
  ...props
}: PictureWordsFieldProps & { tools: OptionNoteTools }) {
  const { inputRef, words, onChange, onNewPictures } = props;
  const set = (next: string, cursor: number) => {
    onChange(next);
    inputRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(cursor, cursor);
    });
  };
  const mentions = useNoteMentions({
    tools: tools.mentions,
    text: words,
    wordsLimit: PICTURE_WORDS_MAX_CHARS,
    anchorRef: inputRef,
    apply: set,
    focus: () => inputRef.current?.focus(),
  });
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pictures = [...event.clipboardData.files].filter(({ type }) => type.startsWith("image/"));
    if (pictures.length === 0 || event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    tools.nameNewPictures(pictures, (named) => {
      const before = value.slice(0, selectionStart);
      const behind = value.slice(selectionEnd);
      const names = named.map((picture) => picture.words).join(", ");
      const added = wordsThatFit(
        `${/\S$/u.test(before) ? " " : ""}${names}${/^[\p{L}\p{N}]/u.test(behind) ? " " : ""}`,
        before.length + behind.length,
        PICTURE_WORDS_MAX_CHARS,
      );
      onNewPictures(
        named.flatMap(({ contextId, isNew }) => (isNew ? [contextId] : [])),
        tools.onMovePictures,
      );
      set(`${before}${added}${behind}`, before.length + added.trimEnd().length);
    });
  };
  return <Field {...props} mentions={mentions} onPaste={onPaste} />;
}

function Field({
  id,
  inputRef,
  words,
  onChange,
  onSave,
  mentions,
  onPaste,
}: PictureWordsFieldProps & {
  mentions: NoteMentions | null;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions?.onKey(event.key, event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape" || event.nativeEvent.isComposing) return;
    // The message box around it would take the key as its own.
    event.stopPropagation();
    if (event.key !== "Enter") return;
    event.preventDefault();
    onSave();
  };
  return (
    <>
      <Textarea
        id={id}
        ref={inputRef}
        size="sm"
        rows={2}
        style={{ resize: "vertical", maxHeight: "40dvh" }}
        value={words}
        maxLength={PICTURE_WORDS_MAX_CHARS}
        aria-controls={mentions?.listProps?.suggestionListId}
        aria-activedescendant={mentions?.listProps?.activeSuggestionId}
        onChange={(event) => {
          const { value, selectionStart } = event.currentTarget;
          onChange(value);
          mentions?.follow(value, selectionStart, true);
        }}
        onSelect={(event) => {
          const { value, selectionStart } = event.currentTarget;
          mentions?.follow(value, selectionStart, false);
        }}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          onPaste?.(event);
          const text = event.clipboardData.getData("text/plain");
          const shown = shownWords(text);
          if (event.defaultPrevented || shown === text) return;
          event.preventDefault();
          event.currentTarget.ownerDocument.execCommand("insertText", false, shown);
        }}
      />
      <WordsCount length={words.length} max={PICTURE_WORDS_MAX_CHARS} className="self-end" />
      {mentions?.menu}
    </>
  );
}
