import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { buildFileLinkParentSuffixByPath, fileLinkLabel } from "@t3tools/shared/fileLinks";
import { isMarkdownFileLinkLabel } from "@t3tools/shared/markdownLinks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";
import type { Nodes, Root } from "hast";
import { use, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";

import { markdownFileChips, type MarkdownLinkBase } from "~/components/chat/markdownFileChips";
import { renderedMarkdownFragmentId } from "~/components/chat/markdownFragments";
import { hastPlainTextDeep } from "~/components/chat/markdownHast.logic";
import { pageColumnsKey } from "~/components/chat/chatColumnsStore";
import { PageColumnsSlotContext, usePageColumns } from "~/components/pageColumns/usePageColumns";
import { Spinner } from "~/components/ui/spinner";
import { type MarkdownFileLinkMeta, normalizeMarkdownLinkHrefKey } from "~/markdown-links";
import { useClientSettings } from "~/hooks/useSettings";
import type { CopyCitationOptions } from "~/lib/copyCitation";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { FileMarkdownPreview, fileMarkdownBaseDir } from "./FileMarkdownPreview";
import { FILE_FLOW_CLASS, FILE_LANE, fileLaneStyle } from "./fileColumns";
import {
  type FileLineSelectionRange,
  FileSelectionToolbar,
  resolveVisibleSelectionPlacement,
} from "./FileSelectionToolbar";
import { useRegisterFileQuote } from "./fileQuoteAction";
import { selectRenderedContentOnSelectAll } from "./fileSurfaceChrome";
import { countLineBreaks } from "./fullFileText";
import { findMarkdownFragment, type MarkdownPiece } from "./markdownPieces";
import { markdownSourceLines, selectedSourceLines } from "./markdownSourceLines";
import { createPositionMemory, previewPositionKey } from "./previewPosition";
import type { ReadOnlySourceQuoteSelection } from "./ReadOnlySourcePreview";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";

const ESTIMATED_LINE_PX = 24;
const DRAW_DISTANCE_PX = 800;

const sourceLinesByPieces = new WeakMap<
  readonly MarkdownPiece[],
  ReturnType<typeof markdownSourceLines>
>();

/** Quotes words marked in the rendered file as the lines of the file they come from. */
function MarkdownQuoteBar(props: {
  readonly container: HTMLElement | null;
  readonly scroller: HTMLElement | null;
  readonly fileKey: string;
  readonly text: string;
  readonly pieces: readonly MarkdownPiece[];
  readonly onQuoteSelection: (selection: ReadOnlySourceQuoteSelection) => void;
}) {
  const { container, pieces, text } = props;
  const math = useClientSettings((settings) => settings.mathRenderingEnabled);
  const readLines = () => {
    let lines = sourceLinesByPieces.get(pieces);
    if (!lines) {
      lines = markdownSourceLines(maskMarkdownFrontmatter(text), pieces, math);
      sourceLinesByPieces.set(pieces, lines);
    }
    return lines;
  };
  const readSelection = () => {
    const selection = container?.ownerDocument.getSelection();
    if (!container || !selection || selection.isCollapsed || selection.rangeCount !== 1)
      return null;
    const range = selection.getRangeAt(0);
    const isWhole = aroundWholeList(container, range) !== null;
    return (isWhole || container.contains(range.commonAncestorContainer)) &&
      range.toString().trim() !== ""
      ? { range, isWhole, words: selection.toString().trim() }
      : null;
  };
  const selectedLines = (): FileLineSelectionRange | null => {
    const selected = readSelection();
    if (!selected) return null;
    const wholeFile = { startLine: 1, endLine: countLineBreaks(text.trimEnd()) + 1 };
    if (selected.isWhole) return wholeFile;
    const lines = selectedSourceLines(selected.range, readLines);
    return lines === "unknown" ? { ...wholeFile, words: selected.words } : lines;
  };
  const quote = (
    lines: FileLineSelectionRange,
    focusComposer: boolean,
    copies?: CopyCitationOptions,
  ) => {
    props.onQuoteSelection({
      ...lines,
      contents: text,
      focusComposer,
      ...(copies ? { copies } : {}),
    });
    if (!copies) container?.ownerDocument.getSelection()?.removeAllRanges();
  };
  useRegisterFileQuote((copies) => {
    const lines = selectedLines();
    if (lines) quote(lines, false, copies ? { notifySuccess: true } : undefined);
    return lines !== null;
  });
  return (
    <FileSelectionToolbar
      container={container}
      resetKey={props.fileKey}
      resolveSelection={() => {
        const range = readSelection()?.range;
        const bounds = (props.scroller ?? container)?.getBoundingClientRect();
        const placement =
          range &&
          bounds &&
          resolveVisibleSelectionPlacement(bounds, Array.from(range.getClientRects()));
        return placement
          ? {
              readRange: selectedLines,
              placement,
            }
          : null;
      }}
      onQuote={(lines) => quote(lines, true)}
      onCopyCitation={(lines) => quote(lines, false, {})}
    />
  );
}

const LIST_CONTENT_SELECTOR = ":scope > .legend-list-content-container";

const mountedPieces = (content: HTMLElement) =>
  content.querySelectorAll("[data-markdown-find-row]");

/**
 * The text ChatMarkdown shows for `tree`, as find reads it from the DOM. Blocks are joined by
 * "\0", not whitespace, so query spaces never match across blocks. File chips are included; other
 * labels components add are missing, and a mounted piece's own count corrects that.
 */
export function renderedMarkdownText(tree: Root, base: MarkdownLinkBase): string {
  const chips = markdownFileChips(tree, base);
  const parentSuffixByPath = buildFileLinkParentSuffixByPath(
    [...chips.values()].map((meta) => meta.filePath),
  );
  const chipLabel = (meta: MarkdownFileLinkMeta) =>
    fileLinkLabel(
      {
        path: meta.filePath,
        ...(meta.line !== undefined ? { line: meta.line } : {}),
        ...(meta.column !== undefined ? { column: meta.column } : {}),
        ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
      },
      parentSuffixByPath,
    );

  const blocks: string[] = [];
  let text = "";
  const flush = () => {
    if (text) blocks.push(text);
    text = "";
  };
  const visit = (node: Nodes, inPre: boolean, inLink = false) => {
    if (node.type === "text") {
      if (inPre) text += node.value;
      else {
        const value = node.value.replace(/[ \t\n\r\f]+/g, " ");
        text += text.endsWith(" ") && value.startsWith(" ") ? value.slice(1) : value;
      }
      return;
    }
    if (node.type !== "element" && node.type !== "root") return;
    const tag = node.type === "element" ? node.tagName : "";
    if (tag === "svg") return;
    // Text only screen readers get, such as the footnotes heading, is not shown, so find skips it.
    const className = node.type === "element" ? node.properties.className : undefined;
    if (Array.isArray(className) && className.includes("sr-only")) {
      flush();
      return;
    }
    const meta = node.type === "element" ? chips.get(node) : undefined;
    if (meta && node.type === "element") {
      if (tag === "img" && inLink) {
        // A chip inside a link would nest links, so ChatMarkdown shows the alt text instead.
        text += String(node.properties.alt ?? "") || meta.basename;
        return;
      }
      if (tag === "code" || tag === "img") {
        text += chipLabel(meta);
        return;
      }
      const href = String(node.properties.href);
      // Path, blank, and image-only labels are a chip; any other label is the link itself.
      if (isMarkdownFileLinkLabel(hastPlainTextDeep(node), normalizeMarkdownLinkHrefKey(href))) {
        text += chipLabel(meta);
      } else {
        for (const child of node.children) visit(child, inPre, true);
      }
      return;
    }
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre", inLink || tag === "a");
    if (block) flush();
  };
  visit(tree, false);
  flush();
  return blocks.join("\0");
}

// A piece's shown text for find, collected once. Parsing a file again makes new trees, so entries
// for old text are dropped with them.
const findTextByTree = new WeakMap<Root, string>();

const savedPositions = createPositionMemory<{
  readonly index: number;
  readonly viewOffset: number;
}>();

function findScopedFragmentTarget(
  container: HTMLElement,
  normalizedId: string,
): HTMLElement | null {
  for (const element of container.querySelectorAll<HTMLElement>("[id]")) {
    if (renderedMarkdownFragmentId(element.id) === normalizedId) return element;
  }
  return null;
}

/**
 * What a selection holds before and after the list when it holds the whole list, of which only
 * some pieces are mounted; null when it holds a part.
 */
function aroundWholeList(container: HTMLElement, range: Range) {
  const list = container.firstElementChild;
  if (!list) return null;
  const { ownerDocument } = container;
  const listRange = ownerDocument.createRange();
  listRange.selectNode(list);
  type Point = readonly [Node, number];
  const listStart: Point = [listRange.startContainer, listRange.startOffset];
  const listEnd: Point = [listRange.endContainer, listRange.endOffset];
  const selectionStart: Point = [range.startContainer, range.startOffset];
  const selectionEnd: Point = [range.endContainer, range.endOffset];
  // A span whose end comes before its start collapses to no text.
  const span = (from: Point, to: Point) => {
    const part = ownerDocument.createRange();
    part.setStart(...from);
    part.setEnd(...to);
    return part;
  };
  const startsOutside = range.compareBoundaryPoints(Range.START_TO_START, listRange) <= 0;
  const endsOutside = range.compareBoundaryPoints(Range.END_TO_END, listRange) >= 0;
  // A page-wide Select All in Chromium can end in the last row's text instead of past the list,
  // so a side inside the list counts only if it leaves none of the list's text out. A selection
  // wholly inside the list is left to the rendered pieces.
  if (
    !(startsOutside || endsOutside) ||
    !range.intersectsNode(list) ||
    (!startsOutside && span(listStart, selectionStart).toString().trim()) ||
    (!endsOutside && span(selectionEnd, listEnd).toString().trim())
  ) {
    return null;
  }
  return { before: span(selectionStart, listStart), after: span(listEnd, selectionEnd) };
}

/** Copies the file's source in place of a wholly selected list, keeping selected text around it. */
function copyEnclosedMarkdown(event: ClipboardEvent, container: HTMLElement, markdown: string) {
  const selection = container.ownerDocument.getSelection();
  if (!event.clipboardData || selection?.rangeCount !== 1) return;
  const around = aroundWholeList(container, selection.getRangeAt(0));
  if (!around) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  // Selection text keeps the page's line breaks between blocks; Range.toString drops them.
  const textOf = (part: Range) => {
    selection.removeAllRanges();
    selection.addRange(part);
    return selection.toString();
  };
  const text = [textOf(around.before), markdown, textOf(around.after)]
    .filter((part) => part.trim())
    .join("\n");
  if (anchorNode && focusNode) {
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }
  event.preventDefault();
  // A rendered piece's own handler may already have written just its part.
  event.clipboardData.clearData();
  event.clipboardData.setData("text/plain", text);
}

// LegendList unmounts rows that leave its draw distance, which moves the start of a selection
// dragged past them. Keep the selected rows, and every row between them, mounted.
function useSelectedRowIndices(container: HTMLElement | null) {
  const [span, setSpan] = useState<readonly [number, number] | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to document selectionchange to track which rows a native selection covers
  useEffect(() => {
    if (!container) return;
    const { ownerDocument } = container;
    const update = () => {
      const selection = ownerDocument.getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount > 0
          ? selection.getRangeAt(0)
          : null;
      let first = Infinity;
      let last = -Infinity;
      if (range?.intersectsNode(container)) {
        for (const row of container.querySelectorAll<HTMLElement>("[data-markdown-find-row]")) {
          if (!range.intersectsNode(row)) continue;
          const index = Number(row.dataset.markdownFindRow);
          first = Math.min(first, index);
          last = Math.max(last, index);
        }
      }
      setSpan((current) =>
        first > last
          ? null
          : current?.[0] === first && current[1] === last
            ? current
            : [first, last],
      );
    };
    ownerDocument.addEventListener("selectionchange", update);
    return () => {
      ownerDocument.removeEventListener("selectionchange", update);
      setSpan(null);
    };
  }, [container]);
  return span ? Array.from({ length: span[1] - span[0] + 1 }, (_, i) => span[0] + i) : undefined;
}

/** Renders a Markdown file's pieces in a virtualized list; task offsets are file offsets. */
export function ChunkedMarkdown(props: {
  /** The whole file, which copying all of it copies. */
  readonly text: string;
  readonly pieces: readonly MarkdownPiece[];
  /** Shows a spinner after the last piece while more of the file streams in. */
  readonly loading?: boolean;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
  readonly onQuoteSelection?: ((selection: ReadOnlySourceQuoteSelection) => void) | undefined;
}) {
  const { text, pieces } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const selectedRows = useSelectedRowIndices(container);
  const listRef = useRef<LegendListRef | null>(null);
  const configAtom = serverEnvironment.configValueAtom(props.threadRef.environmentId);
  const homeDirectory = useAtomValue(configAtom, (config) => config?.homeDirectory);
  const windowsDrivePaths = useAtomValue(
    configAtom,
    (config) => config?.environment.capabilities.windowsDrivePaths,
  );
  const positionKey = previewPositionKey(
    props.threadRef.environmentId,
    props.threadRef.threadId,
    props.cwd,
    props.relativePath,
  );
  const columnsSlot = use(PageColumnsSlotContext);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const scroller = content?.parentElement ?? null;
  /** The file whose list has gone to the saved place. */
  const placedKey = useRef<string | null>(null);
  const columns = usePageColumns({
    pageKey: pageColumnsKey("file", positionKey),
    follows: null,
    scroller,
    content,
    flows: mountedPieces,
    keepsPlace: false,
    ...FILE_LANE,
    onLaid: (controller) => {
      const first = controller.firstShown("[data-markdown-find-row]");
      if (!first || placedKey.current !== positionKey) return;
      const index = Number(first.part.dataset.markdownFindRow);
      savedPositions.set(positionKey, { index, viewOffset: first.offset });
    },
  });
  const saved = savedPositions.get(positionKey);
  // The list applies its initial index once, so wait for the saved piece to stream in.
  const awaitingSaved = props.loading && saved !== undefined && saved.index >= pieces.length;
  const spinner = (
    <div className="flex justify-center py-4">
      <Spinner size="md" tone="muted" />
    </div>
  );
  if (awaitingSaved) return spinner;

  // Mirrors what renderItem shows for the piece; links resolve as FileMarkdownPreview's do.
  const linkBase: MarkdownLinkBase = {
    cwd: props.cwd,
    dir: fileMarkdownBaseDir(props.cwd, props.relativePath),
    homeDirectory,
    windowsDrivePaths,
  };
  const findText = (row: number) => {
    const piece = pieces[row];
    if (!piece) return "";
    if (piece.plainText !== undefined) return piece.plainText;
    let shown = findTextByTree.get(piece.tree);
    if (shown === undefined) {
      shown = renderedMarkdownText(piece.tree, linkBase);
      findTextByTree.set(piece.tree, shown);
    }
    return shown;
  };

  /** Runs `then` with a piece, which the list first has to scroll to if it is not mounted. */
  const withRow = (index: number, then: (row: HTMLElement) => void) => {
    const run = () => {
      const row = containerRef.current?.querySelector<HTMLElement>(
        `[data-markdown-find-row="${index}"]`,
      );
      if (row) then(row);
      return row !== null && row !== undefined;
    };
    if (run()) return;
    void listRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false }).then(run);
  };

  const handleFragmentClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const destination = findMarkdownFragment(pieces, href);
    if (destination === null) return;

    event.preventDefault();
    event.stopPropagation();
    const { index, id } = destination;
    withRow(index, (row) => {
      const found = findScopedFragmentTarget(row, id);
      if (found) columns.controller.scrollToElement(found);
    });
  };

  const list = (
    <div
      ref={(node) => {
        containerRef.current = node;
        setContainer(node);
        if (!node) return;
        // Native Select All selects the whole page, so the copy event fires outside the preview.
        const { ownerDocument } = node;
        const copyWholeFile = (event: ClipboardEvent) => copyEnclosedMarkdown(event, node, text);
        ownerDocument.addEventListener("copy", copyWholeFile);
        return () => ownerDocument.removeEventListener("copy", copyWholeFile);
      }}
      className="relative flex min-h-0 flex-1 flex-col"
      style={fileLaneStyle(columns)}
      onClickCapture={handleFragmentClickCapture}
      onKeyDown={selectRenderedContentOnSelectAll}
    >
      <LegendList<MarkdownPiece>
        // The panel keeps this mounted across threads; the initial index only applies on mount.
        key={positionKey}
        ref={listRef}
        data={pieces}
        {...(saved && {
          initialScrollIndex: {
            index: Math.min(saved.index, Math.max(pieces.length - 1, 0)),
            viewOffset: saved.viewOffset,
          },
        })}
        onReady={() => {
          const place = savedPositions.get(positionKey);
          if (columns.count === 1 || !place) {
            placedKey.current = positionKey;
            return;
          }
          withRow(place.index, (row) => {
            columns.controller.showFirst(row, place.viewOffset);
            placedKey.current = positionKey;
          });
        }}
        onScroll={() => {
          const list = listRef.current?.getState();
          // Where the list is says nothing about the first column.
          if (!list || columns.count > 1) return;
          savedPositions.set(positionKey, {
            index: list.start,
            viewOffset: list.positionAtIndex(list.start) - list.scroll,
          });
        }}
        // Rows re-render only when this changes; a new workspace revision re-mints their images.
        extraData={props.workspaceMutationId}
        {...(selectedRows && { alwaysRender: { indices: selectedRows } })}
        keyExtractor={(_piece, index) => String(index)}
        estimatedItemSize={
          ((countLineBreaks(text) + 1) / Math.max(pieces.length, 1)) * ESTIMATED_LINE_PX
        }
        // The later columns show what is below the first one's foot.
        drawDistance={DRAW_DISTANCE_PX + (columns.count - 1) * (scroller?.clientHeight ?? 0)}
        recycleItems={false}
        // Keyboard scrolling only moves the focused element, and clicks keep Select All inside
        // the preview; F6 and opening the file (from the tree too) land here.
        tabIndex={-1}
        aria-keyshortcuts="Space Shift+Space"
        data-workspace-focus-default
        data-file-content-focus
        className="h-full scrollbar-gutter-both outline-none"
        contentContainerClassName="relative py-5"
        ListFooterComponent={props.loading ? spinner : null}
        renderItem={({ item, index }) => (
          <div
            className={cn("pb-5", FILE_FLOW_CLASS)}
            data-columns-flow
            data-markdown-find-row={index}
          >
            {item.plainText === undefined ? (
              <FileMarkdownPreview
                piece={item}
                cwd={props.cwd}
                relativePath={props.relativePath}
                threadRef={props.threadRef}
                workspaceMutationId={props.workspaceMutationId}
                onTaskListChange={props.onTaskListChange}
              />
            ) : (
              <pre className="mx-auto max-w-(--file-lane) overflow-x-auto px-6 font-mono text-xs whitespace-pre">
                {item.plainText}
              </pre>
            )}
          </div>
        )}
      />
      {columnsSlot === undefined ? null : (
        // Only a tab has a place for the button, so only a tab splits into columns.
        <div
          key={positionKey}
          ref={(node) => {
            // The list makes its scrolled box itself, and a new one for another file.
            const list = node?.previousElementSibling;
            if (list) setContent(list.querySelector<HTMLElement>(LIST_CONTENT_SELECTOR));
          }}
          className="absolute"
        >
          {columns.probe}
        </div>
      )}
      {columns.notes}
      {props.onQuoteSelection && !props.loading ? (
        <MarkdownQuoteBar
          container={container}
          scroller={scroller}
          fileKey={positionKey}
          text={text}
          pieces={pieces}
          onQuoteSelection={props.onQuoteSelection}
        />
      ) : null}
      {columnsSlot ? createPortal(columns.control, columnsSlot) : null}
    </div>
  );

  return (
    <RenderedMarkdownFind
      fileKey={positionKey}
      content={pieces}
      rowCount={pieces.length}
      rowText={findText}
      loading={props.loading === true}
      onPaint={columns.controller.paintHighlights}
      showRow={(row) =>
        listRef.current?.scrollToIndex({ index: row, viewPosition: 0, animated: false })
      }
    >
      {list}
    </RenderedMarkdownFind>
  );
}
