import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";

import { cn, isMacPlatform } from "../../lib/utils";
import { textDirection } from "../../textDirection";

export interface LabelWordsEdits {
  readonly editable: () => boolean;
  /** The words change with each key, so the draft always holds them. */
  readonly write: (words: string, isPaste: boolean) => void;
  /** One undo or redo of the message. The caret stays only when these words changed with it. */
  readonly step: (direction: "undo" | "redo") => void;
  /** Tells the message box that its caret is here now. */
  readonly enter: () => void;
  /** `skipsSpace` also passes the space that a new label brings along, to go on writing. */
  readonly leave: (to: "before" | "behind", skipsSpace?: boolean) => void;
  /** Goes to the text line above or below, when `y` is in one. */
  readonly leaveToLine: (x: number, y: number, otherwise: "before" | "behind") => void;
  /** Keys that belong to the message, not to these words, such as the one that sends it. */
  readonly pass: (event: globalThis.KeyboardEvent) => boolean;
}

/** Keeps the pencil of a label on the line of its last word. */
export const NO_BREAK = "\u2060";

/** As much of `added` as fits beside the `kept` length. The words that stand there are never cut. */
export function wordsThatFit(added: string, kept: number, max: number): string {
  const room = Math.max(0, max - kept);
  return added.slice(0, splitsSurrogatePair(added, room) ? room - 1 : room);
}

/** What a copied label shows. Its picture or quote can't stand in the words of another one. */
export const shownWords = (copied: string): string =>
  assistantCitationsToPlainText(
    replaceComposerContextReferences(copied, ({ label }) => label, false),
  );

const ONE_LINE = /\s*[\r\n]+\s*/g;

function readCaret(field: HTMLElement): { start: number; end: number } | null {
  const selection = field.ownerDocument.getSelection();
  if (!selection?.rangeCount || !field.contains(selection.anchorNode)) return null;
  const range = selection.getRangeAt(0);
  const before = range.cloneRange();
  before.selectNodeContents(field);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length };
}

function placeCaret(field: HTMLElement, offset: number): void {
  const text = field.firstChild;
  field.ownerDocument
    .getSelection()
    ?.collapse(text ?? field, text ? Math.min(offset, text.textContent?.length ?? 0) : 0);
}

interface CaretMove {
  readonly isBack: boolean;
  readonly granularity: "character" | "word" | "line" | "lineboundary" | "documentboundary";
}

function moveOf(event: KeyboardEvent<HTMLElement>): CaretMove | null {
  const { key, ctrlKey, metaKey, altKey, currentTarget: field } = event;
  const isMac = isMacPlatform(navigator.platform);
  if (key === "Home" || key === "End") {
    const isWhole = ctrlKey && !isMac;
    return {
      isBack: key === "Home",
      granularity: isWhole ? "documentboundary" : "lineboundary",
    };
  }
  if (key === "ArrowUp" || key === "ArrowDown") {
    return {
      isBack: key === "ArrowUp",
      granularity: isMac && metaKey ? "documentboundary" : "line",
    };
  }
  if ((key !== "ArrowLeft" && key !== "ArrowRight") || (!isMac && altKey)) return null;
  const { direction } = field.ownerDocument.defaultView!.getComputedStyle(field);
  return {
    isBack: key === (direction === "rtl" ? "ArrowRight" : "ArrowLeft"),
    granularity:
      isMac && metaKey ? "lineboundary" : (isMac ? altKey : ctrlKey) ? "word" : "character",
  };
}

/** Chromium takes this field for a part of the text around it, so its own keys run out of it. */
function moveCaretInside(field: HTMLElement, { isBack, granularity }: CaretMove, extend: boolean) {
  const selection = field.ownerDocument.getSelection()!;
  const { anchorNode, anchorOffset } = selection;
  selection.modify(extend ? "extend" : "move", isBack ? "backward" : "forward", granularity);
  if (field.contains(selection.focusNode)) return;
  field.focus({ preventScroll: true });
  placeCaret(field, isBack ? 0 : field.textContent.length);
  if (extend && anchorNode && selection.focusNode) {
    selection.setBaseAndExtent(
      anchorNode,
      anchorOffset,
      selection.focusNode,
      selection.focusOffset,
    );
  }
}

/** Puts the caret into the words of a label. False when it has none to edit in place. */
export function focusLabelWords(label: Node | null, at: "start" | "end"): boolean {
  const field = (label as HTMLElement | null)?.querySelector?.<HTMLElement>("[data-label-words]");
  if (!field) return false;
  field.focus({ preventScroll: true });
  placeCaret(field, at === "start" ? 0 : field.textContent.length);
  field.scrollIntoView({ block: "nearest" });
  return true;
}

export const isInLabelWords = (target: EventTarget): boolean =>
  (target as Partial<Element>).closest?.("[data-label-words]") != null;

/**
 * The person's own words in a label, edited where they stand. The label is one unit of the
 * message's text, so this is a plain text field of its own that wraps with the lines around it.
 */
export function LabelWords({
  words,
  asStored,
  maxLength,
  label,
  edits,
  onEditing,
}: {
  words: string;
  /** What the label can hold of typed words. */
  asStored: (words: string) => string;
  maxLength: number;
  label: string;
  edits: LabelWordsEdits;
  onEditing: (editing: boolean) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const isMoving = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser owns the text of an editable element, so words that changed elsewhere, as with undo, are written into it
  useLayoutEffect(() => {
    const field = ref.current!;
    const shown = field.textContent;
    // A space at the end is not part of the words yet, and stays while more is typed.
    if (shown === words || (shown && asStored(shown) === words)) return;
    field.textContent = words;
    if (field.ownerDocument.activeElement !== field) return;
    let same = 0;
    while (
      same < Math.min(shown.length, words.length) &&
      shown.at(-1 - same) === words.at(-1 - same)
    )
      same += 1;
    placeCaret(field, words.length - same);
  }, [asStored, words]);

  const replaceMarked = (text: string, isPaste: boolean) => {
    const field = ref.current!;
    const caret = readCaret(field);
    if (!caret || !edits.editable()) return;
    const shown = field.textContent;
    const kept = shown.length - (caret.end - caret.start);
    const added = wordsThatFit(text.replace(ONE_LINE, " "), kept, maxLength);
    field.textContent = shown.slice(0, caret.start) + added + shown.slice(caret.end);
    placeCaret(field, caret.start + added.length);
    edits.write(field.textContent, isPaste);
  };

  const onBeforeInput = useEffectEvent((event: InputEvent) => {
    event.stopPropagation();
    const { inputType, data } = event;
    if (inputType === "historyUndo" || inputType === "historyRedo") {
      event.preventDefault();
      edits.step(inputType === "historyUndo" ? "undo" : "redo");
      return;
    }
    if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      event.preventDefault();
      edits.leave("behind", true);
      return;
    }
    const field = ref.current!;
    const caret = readCaret(field);
    const marked = caret ? caret.end - caret.start : 0;
    const isTooLong =
      data !== null &&
      !event.isComposing &&
      field.textContent.length - marked + data.length > maxLength;
    if (!edits.editable() || isTooLong) event.preventDefault();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React has no event for the browser's beforeinput, which names undo, line breaks and text that would be too long
  useLayoutEffect(() => {
    const field = ref.current!;
    const listener = (event: InputEvent) => onBeforeInput(event);
    field.addEventListener("beforeinput", listener);
    return () => field.removeEventListener("beforeinput", listener);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const { key, shiftKey } = event;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const command = event.metaKey || event.ctrlKey;
    if (command && !event.altKey && /^[zy]$/i.test(key)) {
      take();
      edits.step(key.toLowerCase() === "y" || shiftKey ? "redo" : "undo");
      return;
    }
    if (edits.pass(event.nativeEvent)) {
      take();
      return;
    }
    if (key === "Enter" || key === "Escape") {
      take();
      edits.leave("behind", true);
      return;
    }
    const field = event.currentTarget;
    const caret = readCaret(field);
    const isAt = (offset: number) => caret?.start === offset && caret.end === offset;
    if (key === "Backspace" || key === "Delete") {
      event.stopPropagation();
      if (isAt(key === "Backspace" ? 0 : field.textContent.length)) event.preventDefault();
      return;
    }
    if (command && key.toLowerCase() === "a") {
      take();
      field.ownerDocument.getSelection()!.selectAllChildren(field);
      return;
    }
    const move = moveOf(event);
    if (!move || !caret) return;
    take();
    const isEmpty = caret.start === caret.end;
    if (isEmpty && !shiftKey && move.granularity !== "lineboundary") {
      if (move.granularity === "line") {
        const lines = field.getClientRects();
        const line = lines[move.isBack ? 0 : lines.length - 1];
        const place = field.ownerDocument.getSelection()!.getRangeAt(0).getClientRects()[0] ?? line;
        if (!line || !place) return;
        const middle = (place.top + place.bottom) / 2;
        if (middle >= line.top && middle <= line.bottom) {
          const y = move.isBack ? line.top - line.height / 2 : line.bottom + line.height / 2;
          edits.leaveToLine(place.left, y, move.isBack ? "before" : "behind");
          return;
        }
      } else if (isAt(move.isBack ? 0 : field.textContent.length)) {
        edits.leave(move.isBack ? "before" : "behind");
        return;
      }
    }
    isMoving.current = true;
    moveCaretInside(field, move, shiftKey);
    isMoving.current = false;
  };

  const onCopy = (event: ClipboardEvent<HTMLElement>, cut: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    const caret = readCaret(event.currentTarget);
    if (!caret || caret.start === caret.end) return;
    event.clipboardData.setData(
      "text/plain",
      event.currentTarget.textContent.slice(caret.start, caret.end),
    );
    if (cut) replaceMarked("", true);
  };

  return (
    <span
      ref={ref}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      aria-multiline="false"
      dir={textDirection(words)}
      spellCheck
      className="cursor-text rounded-none whitespace-pre-wrap wrap-anywhere outline-none select-text"
      data-label-words=""
      onFocus={() => {
        if (isMoving.current) return;
        onEditing(true);
        edits.enter();
      }}
      onBlur={(event) => {
        if (isMoving.current) return;
        const field = event.currentTarget;
        const stored = asStored(field.textContent);
        if (field.textContent !== stored) field.textContent = stored;
        onEditing(false);
      }}
      onInput={(event) => {
        event.stopPropagation();
        const field = event.currentTarget;
        // Chromium leaves a line break behind in an emptied field.
        if (!field.textContent) field.replaceChildren();
        edits.write(field.textContent.replace(ONE_LINE, " "), false);
      }}
      onKeyDown={onKeyDown}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text/plain");
        // A picture alone goes to the message, as from the text around the label.
        if (!text && event.clipboardData.files.length > 0) return;
        event.preventDefault();
        event.stopPropagation();
        if (text) replaceMarked(shownWords(text), true);
      }}
      onCopy={(event) => onCopy(event, false)}
      onCut={(event) => onCopy(event, true)}
    />
  );
}

/** How much of the limit is used, once most of it is. */
export function WordsCount({
  length,
  max,
  className,
}: {
  length: number;
  max: number;
  className?: string;
}) {
  if (length < max * 0.8) return null;
  return (
    <span
      className={cn(
        "text-xs tabular-nums",
        length >= max
          ? "text-destructive-foreground"
          : length >= max * 0.9
            ? "text-warning-foreground"
            : "text-muted-foreground",
        className,
      )}
    >
      {length.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
    </span>
  );
}
