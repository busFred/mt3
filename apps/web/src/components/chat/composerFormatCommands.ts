import type { CommandProps, Editor, JSONContent } from "@tiptap/core";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { markListsRebuilt } from "@t3tools/client-runtime/composer-editor/list-numbers";
import { insertTable } from "@t3tools/client-runtime/composer-editor/tables";
import { collapseShownMarkdownSource } from "@t3tools/client-runtime/composer-editor/markdown-source";
import {
  flatToMarkdown,
  flatToPm,
  markdownToFlat,
  pmToFlat,
  serializedMarkdownOffset,
  serializeEditorDoc,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";

import {
  type ComposerBlockFormat,
  insertComposerLink,
  toggleComposerBlock,
} from "./composerBlockFormat";

const MARKS = ["bold", "italic", "strike", "code"] as const;
const BLOCKS = [
  "codeBlock",
  "blockquote",
  "bulletList",
  "orderedList",
  "taskList",
  "table",
] as const;

export type ComposerMarkFormat = (typeof MARKS)[number];
export type ComposerFormat = ComposerMarkFormat | ComposerBlockFormat | "table" | "link";

export const isMark = (format: ComposerFormat): format is ComposerMarkFormat =>
  (MARKS as readonly string[]).includes(format);

/** Text styles are plain Markdown while the caret is in them, so they are read from a parsed copy. */
export function readComposerFormats(state: EditorState): ComposerFormat[] {
  const tr = state.tr;
  // Its type asks for all command props, but it only reads the transaction.
  collapseShownMarkdownSource({ tr } as CommandProps);
  const { selection } = tr;
  const caretMarks = new Set(
    (tr.storedMarks ?? state.storedMarks ?? selection.$from.marks()).map((mark) => mark.type.name),
  );
  const active: ComposerFormat[] = MARKS.filter((name) => {
    if (selection.empty) return caretMarks.has(name);
    let some = false;
    let every = true;
    tr.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (!node.isText || !node.text?.trim()) return;
      some = true;
      if (!node.marks.some((mark) => mark.type.name === name)) every = false;
    });
    return some && every;
  });
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const block = BLOCKS.find((name) => name === $from.node(depth).type.name);
    if (block) return [...active, block];
  }
  return active;
}

export function applyComposerFormat(
  editor: Editor,
  format: ComposerFormat,
  build: (markdown: string) => JSONContent,
): void {
  if (!editor.isEditable) return;
  const { view } = editor;
  view.focus();
  if (isMark(format)) {
    editor.chain().command(collapseShownMarkdownSource).toggleMark(format).scrollIntoView().run();
    return;
  }
  if (format === "table") {
    view.dispatch(insertTable(editor.state));
    return;
  }
  const { doc, selection, schema, tr } = editor.state;
  const map = serializeEditorDoc(doc);
  const range = {
    start: flatToMarkdown(map, pmToFlat(map, selection.from)),
    end: flatToMarkdown(map, pmToFlat(map, selection.to)),
  };
  const edit =
    format === "link"
      ? insertComposerLink(map.value, range)
      : toggleComposerBlock(map.value, range, format);
  if (!edit) return;
  const next = schema.nodeFromJSON(build(edit.value));
  // Only the changed blocks, so chips and code blocks around them keep their state.
  let before = 0;
  while (
    before < Math.min(doc.childCount, next.childCount) - 1 &&
    doc.child(before).eq(next.child(before))
  ) {
    before += 1;
  }
  let after = 0;
  while (
    after < Math.min(doc.childCount, next.childCount) - before - 1 &&
    doc.child(doc.childCount - 1 - after).eq(next.child(next.childCount - 1 - after))
  ) {
    after += 1;
  }
  let from = 0;
  let to = 0;
  const blocks = [];
  for (let index = 0; index < doc.childCount - after; index += 1) {
    if (index < before) from += doc.child(index).nodeSize;
    to += doc.child(index).nodeSize;
  }
  for (let index = before; index < next.childCount - after; index += 1) {
    blocks.push(next.child(index));
  }
  markListsRebuilt(tr).replaceWith(from, to, blocks);
  const written = serializeEditorDoc(tr.doc);
  const place = (offset: number) =>
    flatToPm(
      written,
      markdownToFlat(written, serializedMarkdownOffset(edit.value, written.value, offset)),
    );
  tr.setSelection(TextSelection.create(tr.doc, place(edit.start), place(edit.end)));
  view.dispatch(tr.scrollIntoView());
}

/** Enter with List assist off: the new line is plain text, out of the list. */
export function newLineOutOfList(editor: Editor): boolean {
  return editor
    .chain()
    .command(collapseShownMarkdownSource)
    .command(({ commands, tr }) => {
      const itemType = () => {
        const { $from } = tr.selection;
        const name = $from.depth > 1 ? $from.node(-1).type.name : null;
        return name === "listItem" || name === "taskItem" ? name : null;
      };
      const start = itemType();
      if (!start) return false;
      if (tr.selection.$from.parent.content.size > 0 && !commands.splitListItem(start))
        return false;
      for (let item = itemType(); item; item = itemType()) {
        if (!commands.liftListItem(item)) return false;
      }
      return true;
    })
    .scrollIntoView()
    .run();
}
