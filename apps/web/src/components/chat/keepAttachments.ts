import { placedLinks } from "@t3tools/client-runtime/composer-editor/links";
import {
  serializeEditorDoc,
  serializeSelection,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import { videoMimeType } from "@t3tools/shared/video";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Fragment, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Selection, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";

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

function attachmentsIn(
  { doc, selection }: EditorState,
  kinds: ReadonlySet<AttachmentKind>,
  records: ComposerDraftContextRecords,
): KeptAttachment[] {
  const places: Array<{ from: number; to: number }> = [];
  const links = kinds.has("link") ? placedLinks(doc) : [];
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      const kind = chipKind(node, records);
      if (kind && kinds.has(kind)) places.push({ from: pos, to: pos + node.nodeSize });
    });
    places.push(...links.filter(({ from, to }) => from >= $from.pos && to <= $to.pos));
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

/** A step that deletes only the attachment, with blanks, is the user removing just that one. */
function isRemovedAlone(tr: Transaction, { from, to }: KeptAttachment): boolean {
  return tr.steps.some((step, index) => {
    if (!(step instanceof ReplaceStep)) return false;
    const doc = tr.docs[index]!;
    const before = tr.mapping.slice(0, index);
    const [start, end] = [before.map(from), before.map(to, -1)];
    if (
      step.from > start ||
      step.to < end ||
      !doc.resolve(step.from).sameParent(doc.resolve(step.to))
    )
      return false;
    const around = (a: number, b: number) => doc.textBetween(a, b, "", "\uFFFC");
    return `${around(step.from, start)}${around(end, step.to)}`.trim() === "";
  });
}

const countOf = (text: string, part: string) => text.split(part).length - 1;

/** Puts back what a cut, a deletion or typing over marked text took and the settings say stays. */
export function keepAttachments(
  tr: Transaction,
  before: EditorState,
  records: ComposerDraftContextRecords,
): void {
  if (!tr.docChanged || before.selection.empty || isHistoryTransaction(tr)) return;
  const kinds = kindsThatStay();
  if (kinds.size === 0) return;
  const marked = attachmentsIn(before, kinds, records);
  if (marked.length === 0) return;
  const textBefore = serializeEditorDoc(before.doc).value;
  const textAfter = serializeEditorDoc(tr.doc).value;
  const missing = new Map(
    marked.map(({ source }) => [source, countOf(textBefore, source) - countOf(textAfter, source)]),
  );
  const steps = tr.steps.length;
  const kept = marked.filter((attachment) => {
    const left = missing.get(attachment.source)!;
    if (left <= 0) return false;
    missing.set(attachment.source, left - 1);
    return !isRemovedAlone(tr, attachment);
  });
  const { schema } = tr.doc.type;
  const change = tr.mapping.slice(0, steps);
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
