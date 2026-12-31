import { placedLinks } from "@t3tools/client-runtime/composer-editor/links";
import {
  flatToMarkdown,
  pmToFlat,
  serializeEditorDoc,
  serializeSelection,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import { videoMimeType } from "@t3tools/shared/video";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Fragment, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Selection, type Transaction } from "@tiptap/pm/state";

import { getClientSettings } from "../../hooks/useSettings";
import { isPullRequestSummaryContext } from "../../lib/composerContextRecords";
import type { ComposerDraftContextRecords } from "../composerContextPresentation";

type AttachmentKind = "file" | "video" | "link";

interface KeptAttachment {
  readonly from: number;
  readonly to: number;
  readonly source: string;
  readonly content: Fragment;
}

function kindsThatStay(): ReadonlySet<AttachmentKind> {
  const settings = getClientSettings();
  const stays = (takes: boolean) => !settings.composerCutTakesAttachments || !takes;
  const kinds = new Set<AttachmentKind>();
  if (stays(settings.composerCutTakesFiles)) kinds.add("file");
  if (stays(settings.composerCutTakesVideos)) kinds.add("video");
  if (stays(settings.composerCutTakesLinks)) kinds.add("link");
  return kinds;
}

function chipKind(
  node: ProseMirrorNode,
  records: ComposerDraftContextRecords,
): AttachmentKind | null {
  if (node.type.name === "composer-mention") return "file";
  if (node.type.name !== "composer-context-reference") return null;
  const entry = records.get(String(node.attrs.contextId));
  if (!entry) return null;
  switch (entry.kind) {
    case "file":
      return videoMimeType(entry.record) === null ? "file" : "video";
    case "environment":
      return entry.record.file ? "file" : "link";
    case "thread":
      return "link";
    case "review-comment":
      return isPullRequestSummaryContext(entry.record) ? "link" : null;
    default:
      return null;
  }
}

/** The chips and links of these kinds in part of a text. */
function attachmentsIn(
  doc: ProseMirrorNode,
  ranges: ReadonlyArray<{ readonly from: number; readonly to: number }>,
  kinds: ReadonlySet<AttachmentKind>,
  records: ComposerDraftContextRecords,
): KeptAttachment[] {
  const places: Array<{ from: number; to: number }> = [];
  const links = kinds.has("link") ? placedLinks(doc) : [];
  for (const range of ranges) {
    doc.nodesBetween(range.from, range.to, (node, pos) => {
      const kind = chipKind(node, records);
      if (kind && kinds.has(kind)) places.push({ from: pos, to: pos + node.nodeSize });
    });
    places.push(...links.filter(({ from, to }) => from >= range.from && to <= range.to));
  }
  return places
    .toSorted((a, b) => a.from - b.from)
    .map(({ from, to }) => ({
      from,
      to,
      source: serializeSelection(doc, from, to),
      content: doc.slice(from, to).content,
    }));
}

/** The lines of the code blocks, each with how often it stands there. */
function codeLinesIn(doc: ProseMirrorNode): Map<string, number> {
  const lines = new Map<string, number>();
  doc.descendants((node) => {
    if (!node.type.spec.code) return true;
    for (const line of node.textContent.split("\n")) lines.set(line, (lines.get(line) ?? 0) + 1);
    return false;
  });
  return lines;
}

/** Whether a change turned the line of an attachment into code, which writes the attachment out. */
function becomesCode(before: ProseMirrorNode, after: ProseMirrorNode) {
  const old = codeLinesIn(before);
  const added = codeLinesIn(after);
  const map = serializeEditorDoc(before);
  const seen = new Map<number, boolean>();
  return ({ from }: KeptAttachment): boolean => {
    const at = flatToMarkdown(map, pmToFlat(map, from));
    const start = map.value.lastIndexOf("\n", at - 1) + 1;
    const known = seen.get(start);
    if (known !== undefined) return known;
    const line = map.value.slice(start).split("\n", 1)[0]!;
    const left = (added.get(line) ?? 0) - (old.get(line) ?? 0);
    // Each new line of code stands for one line of the text.
    if (left > 0) added.set(line, added.get(line)! - 1);
    seen.set(start, left > 0);
    return left > 0;
  };
}

const textIn = (doc: ProseMirrorNode, from: number, to: number) =>
  doc.textBetween(from, to, "\n", "\uFFFC").trim();

/** Whether the change deletes nothing but this, with blanks: then the user means just that one. */
function isRemovedAlone(tr: Transaction, { from, to }: KeptAttachment): boolean {
  const deleted: string[] = [];
  let staysInLine = true;
  tr.steps.forEach((step, index) => {
    const doc = tr.docs[index]!;
    step.getMap().forEach((start, end) => {
      if (start === end) return;
      const text = textIn(doc, start, end);
      if (text !== "") deleted.push(text);
      // All of the text, or a cell of a table, was marked and not the chip.
      if (!doc.resolve(start).parent.inlineContent) staysInLine = false;
    });
  });
  return staysInLine && deleted.join("\n") === textIn(tr.docs[0]!, from, to);
}

/** What a change of marked text takes away although the settings say that it stays. */
function attachmentsToKeep(
  tr: Transaction,
  before: EditorState,
  records: ComposerDraftContextRecords,
): KeptAttachment[] {
  const kinds = kindsThatStay();
  if (kinds.size === 0) return [];
  const ranges = before.selection.ranges.map(({ $from, $to }) => ({
    from: $from.pos,
    to: $to.pos,
  }));
  const marked = attachmentsIn(before.doc, ranges, kinds, records);
  if (marked.length === 0) return [];
  const inAll = (doc: ProseMirrorNode) => {
    const all = attachmentsIn(doc, [{ from: 0, to: doc.content.size }], kinds, records);
    return (source: string) => all.filter((attachment) => attachment.source === source).length;
  };
  const [countBefore, countAfter] = [inAll(before.doc), inAll(tr.doc)];
  const missing = new Map(
    marked.map(({ source }) => [source, countBefore(source) - countAfter(source)]),
  );
  const isWrittenOut = becomesCode(before.doc, tr.doc);
  const gone: KeptAttachment[] = [];
  for (const attachment of marked) {
    if (isWrittenOut(attachment))
      missing.set(attachment.source, missing.get(attachment.source)! - 1);
    else gone.push(attachment);
  }
  return gone.filter((attachment) => {
    const left = missing.get(attachment.source)!;
    if (left <= 0) return false;
    missing.set(attachment.source, left - 1);
    return !isRemovedAlone(tr, attachment);
  });
}

/** The marked text that a cut takes to the clipboard: without what stays in the box. */
export function markedWithoutKept(state: EditorState, records: ComposerDraftContextRecords) {
  const { tr } = state;
  for (const { from, to } of attachmentsToKeep(
    state.tr.deleteSelection(),
    state,
    records,
  ).reverse()) {
    const isBeforeBlank = /^\s/u.test(tr.doc.resolve(to).nodeAfter?.text ?? "");
    tr.delete(from, isBeforeBlank && to < state.selection.to ? to + 1 : to);
  }
  return { doc: tr.doc, selection: tr.selection };
}

/** Puts back what a cut, a deletion or typing over marked text took and the settings say stays. */
export function keepAttachments(
  tr: Transaction,
  before: EditorState,
  records: ComposerDraftContextRecords,
): void {
  if (!tr.docChanged || before.selection.empty || isHistoryTransaction(tr)) return;
  const kept = attachmentsToKeep(tr, before, records);
  const { schema } = tr.doc.type;
  const change = tr.mapping.slice(0, tr.steps.length);
  // From the last to the first, so that each lands in front of the ones behind it.
  for (const { from, content } of kept.reverse()) {
    let at = Selection.near(tr.doc.resolve(change.map(from, -1))).from;
    if (tr.doc.resolve(at).parent.type.spec.code) {
      at = tr.doc.resolve(at).before();
      tr.insert(at, schema.nodes.paragraph!.create());
      at += 1;
    }
    const $at = tr.doc.resolve(at);
    const next = $at.nodeAfter;
    if (!next?.isText || !/^\s/u.test(next.text!)) tr.insert(at, schema.text(" "));
    tr.insert(at, content);
    const previous = $at.nodeBefore;
    if (previous && !(previous.isText && /\s$/u.test(previous.text!)))
      tr.insert(at, schema.text(" "));
  }
}
