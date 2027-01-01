import type { EditorSelection } from "@pierre/diffs/edit";
import { useGT } from "gt-react";
import { ClipboardCopyIcon, MessageCircleIcon, QuoteIcon } from "lucide-react";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { type AssistantCitationSourceAnchor, withClickPoint } from "~/lib/assistantTextSelection";
import type { CopyCitationOptions } from "~/lib/copyCitation";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { readLocalApi } from "~/localApi";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { usePortalContainer } from "../ui/portal-container";
import { FileQuoteActionContext, useRegisterFileQuote } from "./fileQuoteAction";
import { isEditableTarget } from "./sourceSelection";

export interface FileLineSelectionRange {
  readonly startLine: number;
  readonly endLine: number;
  /** The marked words, which stand for the lines where those are not certain. */
  readonly words?: string;
}

export type FileSelectionPlacement = Pick<
  Parameters<typeof resolveSelectionToolbarPosition>[0],
  "bounds" | "selection" | "anchorLeft"
>;

export interface ResolvedFileSelection {
  /** Called only when an action needs the lines. */
  readonly readRange: () => FileLineSelectionRange | null;
  /** The marked text, where the box of its comment opens. */
  readonly anchor: AssistantCitationSourceAnchor;
  /** Null while it is out of sight. */
  readonly placement: FileSelectionPlacement | null;
}

/** Whether any Pierre editor selection covers a non-empty character span. */
export function hasNonCollapsedEditorSelection(
  selections: ReadonlyArray<Pick<EditorSelection, "start" | "end">> | undefined,
): boolean {
  return (
    selections?.some(
      (selection) =>
        selection.start.line !== selection.end.line ||
        selection.start.character !== selection.end.character,
    ) ?? false
  );
}

/** Converts non-collapsed Pierre editor selections into a 1-based inclusive line span. */
export function resolveEditorSelectedLineRange(
  selections: ReadonlyArray<Pick<EditorSelection, "start" | "end">> | undefined,
  lineCount: number,
): FileLineSelectionRange | null {
  if (!selections || selections.length === 0 || lineCount <= 0) return null;
  let minLine = Number.POSITIVE_INFINITY;
  let maxLine = 0;

  for (const selection of selections) {
    const startIsAfter =
      selection.start.line > selection.end.line ||
      (selection.start.line === selection.end.line &&
        selection.start.character > selection.end.character);
    const start = startIsAfter ? selection.end : selection.start;
    const end = startIsAfter ? selection.start : selection.end;
    if (start.line === end.line && start.character === end.character) continue;

    const startLine = Math.max(1, Math.min(lineCount, start.line + 1));
    // A range ending at column 0 of a later line covers through the previous line's break.
    const rawEndLine = end.line > start.line && end.character === 0 ? end.line : end.line + 1;
    const endLine = Math.max(startLine, Math.min(lineCount, rawEndLine));
    minLine = Math.min(minLine, startLine);
    maxLine = Math.max(maxLine, endLine);
  }

  return maxLine >= minLine ? { startLine: minLine, endLine: maxLine } : null;
}

export function resolveVisibleSelectionPlacement(
  bounds: DOMRect,
  rects: ReadonlyArray<DOMRect>,
): FileSelectionPlacement | null {
  const visible = rects.filter(
    (rect) => (rect.width > 0 || rect.height > 0) && isSelectionRectVisible(rect, [bounds]),
  );
  if (visible.length === 0) return null;
  return {
    bounds,
    selection: {
      top: Math.min(...visible.map((rect) => rect.top)),
      bottom: Math.max(...visible.map((rect) => rect.bottom)),
    },
    anchorLeft: Math.max(bounds.left, Math.min(...visible.map((rect) => rect.left))),
  };
}

/** The selected lines of a source view that are drawn. */
export function mountedLinesRange(
  shadowRoot: ShadowRoot,
  lines: FileLineSelectionRange,
): Range | null {
  const rows = [...shadowRoot.querySelectorAll<HTMLElement>("[data-line]")].filter((row) => {
    const line = Number(row.dataset.line);
    return line >= lines.startLine && line <= lines.endLine;
  });
  const [first, last] = [rows[0], rows.at(-1)];
  if (!first || !last) return null;
  const range = shadowRoot.ownerDocument.createRange();
  range.setStartBefore(first);
  range.setEndAfter(last);
  return range;
}

interface ActiveFileSelection {
  readonly container: HTMLElement;
  readonly resetKey: string | number | undefined;
  readonly placement: FileSelectionPlacement;
}

export function FileSelectionToolbar({
  container,
  disabled = false,
  resetKey,
  watchKeyboard = false,
  toolbarElementRef,
  resolveSelection,
  onCite,
  onCopyCitation,
  onComment,
}: {
  readonly container: HTMLElement | null;
  readonly disabled?: boolean;
  readonly resetKey?: string | number;
  readonly watchKeyboard?: boolean;
  readonly toolbarElementRef?: RefObject<HTMLDivElement | null>;
  readonly resolveSelection: () => ResolvedFileSelection | null;
  readonly onCite: (range: FileLineSelectionRange, anchor: AssistantCitationSourceAnchor) => void;
  readonly onCopyCitation: (range: FileLineSelectionRange, options: CopyCitationOptions) => void;
  readonly onComment?: (range: FileLineSelectionRange) => void;
}) {
  const [activeSelection, setActiveSelection] = useState<ActiveFileSelection | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const shortcutLabel = useContext(FileQuoteActionContext)?.shortcutLabel ?? null;

  const isStale =
    activeSelection !== null &&
    (disabled ||
      container === null ||
      activeSelection.container !== container ||
      activeSelection.resetKey !== resetKey);
  if (isStale) {
    setActiveSelection(null);
  }
  const placement = isStale ? null : (activeSelection?.placement ?? null);

  const readSelection = useEffectEvent(() => resolveSelection());

  const dismiss = () => {
    actionsRef.current?.cancel();
    setActiveSelection(null);
  };

  const act = (
    action: (range: FileLineSelectionRange, selected: ResolvedFileSelection) => void,
  ) => {
    // A keystroke can change the selection before the pending refresh replaces this snapshot.
    const selected = resolveSelection();
    const range = selected?.readRange();
    dismiss();
    if (selected && range) action(range, selected);
    return Boolean(range);
  };
  const cite = (place?: (anchor: AssistantCitationSourceAnchor) => AssistantCitationSourceAnchor) =>
    act((range, { anchor }) => onCite(range, place?.(anchor) ?? anchor));
  useRegisterFileQuote((copies) =>
    copies ? act((range) => onCopyCitation(range, { notifySuccess: true })) : cite(),
  );

  // Text that can be edited keeps the system's menu, which has Cut, Paste and the spelling.
  const openMenu = useEffectEvent((event: MouseEvent) => {
    const target = event.composedPath()[0] ?? null;
    if (
      event.defaultPrevented ||
      isEditableTarget(event) ||
      (isElementOfAnyWindow(target) &&
        target.closest("a, button, select, [role=button], img, video, audio"))
    )
      return;
    const api = readLocalApi();
    const selected = resolveSelection();
    if (!api || !selected) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
    const source = contextMenuSourceOf(event);
    const marked = selected.anchor.range.getBoundingClientRect();
    void api.contextMenu
      .show(
        [
          {
            id: "cite",
            label: gt({ context: "verb, button that quotes the selected text" })`Cite`,
          },
          { id: "copy-citation", label: gt`Copy as citation` },
          { id: "copy", label: gt`Copy`, separatorBefore: true },
        ],
        source === "keyboard"
          ? { x: marked.left, y: marked.bottom }
          : { x: event.clientX, y: event.clientY },
        source,
      )
      .then((action) => {
        if (action === "cite") cite();
        else if (action === "copy-citation") act((range) => onCopyCitation(range, {}));
        else if (action === "copy") view.document.execCommand("copy");
      });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !placement) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...placement,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes pointer, scroll, keyboard, and selection events on the file surface DOM
  useEffect(() => {
    if (!container || disabled) return;
    const clear = () => setActiveSelection(null);
    const update = () => {
      const next = readSelection()?.placement;
      setActiveSelection(next ? { container, resetKey, placement: next } : null);
    };
    const actions = observeSelectionActions({
      element: container,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;

    // Pierre's editable surface handles Shift+Arrow, Select All, and Escape internally without firing selectionchange.
    const onKeySelection = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (toolbarRef.current?.contains(event.target as Node)) return;
      if (event.key === "Escape") {
        actions.cancel();
        clear();
        return;
      }
      actions.selectionChanged();
    };
    if (watchKeyboard) {
      container.addEventListener("keydown", onKeySelection);
      container.addEventListener("keyup", onKeySelection);
    }
    container.addEventListener("contextmenu", openMenu);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      container.removeEventListener("contextmenu", openMenu);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      if (watchKeyboard) {
        container.removeEventListener("keydown", onKeySelection);
        container.removeEventListener("keyup", onKeySelection);
      }
      actions.dispose();
      actionsRef.current = null;
    };
  }, [container, disabled, resetKey, view, watchKeyboard]);

  const setToolbarRef = (node: HTMLDivElement | null) => {
    toolbarRef.current = node;
    if (toolbarElementRef) toolbarElementRef.current = node;
  };

  if (!placement || disabled) return null;

  return createPortal(
    <div
      ref={setToolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      data-file-selection-toolbar=""
      className="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={
          shortcutLabel === null
            ? gt`Cite selection in your message`
            : gt`Cite selection in your message (${{ shortcut: shortcutLabel }})`
        }
        onClick={(event) => cite((anchor) => withClickPoint(anchor, event))}
      >
        <QuoteIcon aria-hidden="true" />
        {gt({ context: "verb, button that quotes the selected text" })`Cite`}
        {shortcutLabel === null ? null : <Kbd aria-hidden="true">{shortcutLabel}</Kbd>}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => act((range) => onCopyCitation(range, {}))}
      >
        <ClipboardCopyIcon aria-hidden="true" />
        {gt`Copy as citation`}
      </Button>
      {onComment ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={gt`Comment on selection`}
          onClick={() => act(onComment)}
        >
          <MessageCircleIcon aria-hidden="true" />
          {gt({ context: "verb, adds a comment on selected code" })`Comment`}
        </Button>
      ) : null}
    </div>,
    portalContainer ?? view.document.body,
  );
}
