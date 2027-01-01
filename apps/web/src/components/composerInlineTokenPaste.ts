import { ComposerContextId, type ComposerContextRecord } from "@t3tools/contracts/composerContext";
import type { ComposerContextClipboardFragment } from "@t3tools/contracts/composerContextClipboard";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
  decodeComposerContextClipboardHtml,
} from "@t3tools/shared/composerContextClipboard";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import {
  collectNamedContextReferences,
  formatComposerContextReference,
  replaceComposerContextReferences,
  threadLinkContextReferences,
} from "@t3tools/shared/composerContextReferences";

import { pastedTableMarkdown } from "./pastedTable";
import { restorePastedMarkdownLinks } from "@t3tools/shared/markdownClipboard";
import { readThreadShell } from "~/state/entities";

const threadTitle = (ref: ScopedThreadRef) => readThreadShell(ref)?.title;

// Matches ProseMirror's default clipboard parser, which a custom handlePaste bypasses. A leading
// BOM is not content, and kept it would stop a first-line fence from opening a code block.
export function readPastedPlainText(clipboardData: Pick<DataTransfer, "getData">): string {
  return clipboardData
    .getData("text/plain")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n");
}

export function readPastedComposerClipboard(
  clipboardData: Pick<DataTransfer, "getData">,
  plainTextOnly = false,
  /** The box shows its text as it is written, so only the pictures beside the text come along. */
  literalText = false,
): PastedComposerClipboard {
  const plain = readPastedPlainText(clipboardData);
  if (plainTextOnly) return { text: plain, context: null, hasCopiedContext: false };
  const html = clipboardData.getData("text/html");
  const copied =
    decodeComposerContextFragment(clipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME)) ??
    decodeComposerContextClipboardHtml(html);
  // Only a citation may stand in for the words that other programs show.
  const [citation] = copied?.citation
    ? [
        ...collectNamedContextReferences(copied.citation),
        ...collectAssistantCitations(copied.citation),
      ]
    : [];
  if (copied && citation && citation.source === copied.citation && !literalText)
    return { text: citation.source, context: copied, hasCopiedContext: true, isCitation: true };
  const text = literalText
    ? plain
    : (pastedTableMarkdown(plain, html) ?? restorePastedMarkdownLinks(plain, html));
  const threads = threadLinkContextReferences(text, copied?.records ?? [], threadTitle);
  const source =
    copied?.source ??
    (threads.records[0] ? { environmentId: threads.records[0].environmentId } : null);
  if (source === null) return { text, context: null, hasCopiedContext: false };
  const pastedIds = new Set<string>(
    collectNamedContextReferences(threads.text).map((occurrence) => occurrence.contextId),
  );
  // Pictures that the copied text did not name came along because all of it was copied.
  const unnamed = new Set<string>(
    copied?.records.flatMap((record) =>
      record.kind === "image" &&
      !pastedIds.has(record.contextId) &&
      !copied.records.some(
        (other) =>
          other.kind === "preview-annotation" &&
          !("payload" in other) &&
          other.screenshotContextId === record.contextId,
      )
        ? [record.contextId]
        : [],
    ),
  );
  if (literalText) {
    const records = copied?.records.filter((record) => unnamed.has(record.contextId)) ?? [];
    const context = copied && records.length > 0 ? { ...copied, records } : null;
    return { text, context, hasCopiedContext: context !== null, unnamed };
  }
  for (const contextId of unnamed) pastedIds.add(contextId);
  const records = new Map<string, ComposerContextRecord>();
  for (const record of [...(copied?.records ?? []), ...threads.records]) {
    if (
      record.kind === "preview-annotation" &&
      !("payload" in record) &&
      pastedIds.has(record.contextId) &&
      record.screenshotContextId
    ) {
      pastedIds.add(record.screenshotContextId);
    }
    records.set(record.contextId, record);
  }
  const context: ComposerContextClipboardFragment = {
    version: 1,
    source,
    records: [...records.values()].filter((record) => pastedIds.has(record.contextId)),
  };
  const hasCopiedContext =
    copied?.records.some((record) => pastedIds.has(record.contextId)) ?? false;
  return { text, context, hasCopiedContext, unnamed };
}

export interface PastedComposerClipboard {
  readonly text: string;
  readonly context: ComposerContextClipboardFragment | null;
  readonly hasCopiedContext: boolean;
  readonly isCitation?: boolean;
  /** Pictures of the copied draft that its text did not name, by context id. */
  readonly unnamed?: ReadonlySet<string> | undefined;
}

export function importPastedComposerText(
  { text: pastedText, context: fragment, unnamed = new Set() }: PastedComposerClipboard,
  importContextFragment?: (
    fragment: ComposerContextClipboardFragment,
    unnamed: ReadonlySet<string>,
  ) => ReadonlyMap<string, string>,
  movesFiles = false,
): {
  readonly text: string;
  /**
   * Pictures that join the draft with this paste, beside the text or named in it. With `movesFiles`
   * also the files.
   */
  readonly pictureIds: ReadonlyArray<string>;
} {
  const rewrittenIds =
    fragment && fragment.records.length > 0 ? importContextFragment?.(fragment, unnamed) : null;
  const pasted = new Set<string>([
    ...unnamed,
    ...collectNamedContextReferences(pastedText).map(({ contextId }) => contextId),
  ]);
  const pictureIds = (fragment?.records ?? []).flatMap(({ kind, contextId }) => {
    const moves = kind === "image" || (movesFiles && kind === "file");
    const id = moves && pasted.has(contextId) ? rewrittenIds?.get(contextId) : undefined;
    return id ? [id] : [];
  });
  if (!rewrittenIds || [...rewrittenIds.keys()].every((contextId) => unnamed.has(contextId))) {
    return { text: pastedText, pictureIds };
  }
  const nextId = (contextId: string) => {
    const id = rewrittenIds.get(contextId);
    return id ? ComposerContextId.make(id) : undefined;
  };
  const text = replaceComposerContextReferences(pastedText, (occurrence) => {
    const contextId = nextId(occurrence.contextId);
    return contextId
      ? formatComposerContextReference({
          ...occurrence,
          contextId,
          kind: occurrence.kind === "element" ? "preview-annotation" : occurrence.kind,
        })
      : occurrence.source;
  });
  // A thread the import refused, on a machine this agent cannot read, stays the link it was.
  const linked = threadLinkContextReferences(text, fragment?.records ?? [], threadTitle, (record) =>
    nextId(record.contextId),
  );
  return { text: linked.text, pictureIds };
}
