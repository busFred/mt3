import * as Schema from "effect/Schema";
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useViewportSize } from "~/hooks/useViewportSize";
import { cn } from "~/lib/utils";
import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";
import { answerBoxStyle } from "./ComposerResizeHandle";
import {
  type BoxHandle,
  dragBox,
  fitAnswerShare,
  fitBox,
  questionWindowArea,
  standardBox,
} from "./questionWindow.logic";

const STORAGE_KEY = "t3code:question-window:v1";
const Saved = Schema.Struct({
  /** Null is the standard size in the middle. */
  box: Schema.NullOr(
    Schema.Struct({
      x: Schema.Finite,
      y: Schema.Finite,
      width: Schema.Finite,
      height: Schema.Finite,
    }),
  ),
  /** The answers' part of the width when they stand beside the text, and of the height below it. */
  row: Schema.NullOr(Schema.Finite),
  column: Schema.NullOr(Schema.Finite),
});
const STANDARD: typeof Saved.Type = { box: null, row: null, column: null };

/** Below this the app shows its dialogs as sheets of the whole width. */
const SHEET_BELOW = 640;
const SIDE_BY_SIDE_FROM = 704;

const HANDLES = [
  ["n", "inset-x-2 -top-1 h-2 cursor-ns-resize"],
  ["s", "inset-x-2 -bottom-1 h-2 cursor-ns-resize"],
  ["w", "inset-y-2 -left-1 w-2 cursor-ew-resize"],
  ["e", "inset-y-2 -right-1 w-2 cursor-ew-resize"],
  ["nw", "-top-1 -left-1 size-4 cursor-nwse-resize"],
  ["se", "-right-1 -bottom-1 size-4 cursor-nwse-resize"],
  ["ne", "-top-1 -right-1 size-4 cursor-nesw-resize"],
  ["sw", "-bottom-1 -left-1 size-4 cursor-nesw-resize"],
] as const satisfies ReadonlyArray<readonly [BoxHandle, string]>;

/** Follows a press until it ends. Nothing is kept when the system takes it away. */
function followPress(
  event: ReactPointerEvent<HTMLElement>,
  onMove: (dx: number, dy: number) => void,
  onEnd: (kept: boolean) => void,
): void {
  if (event.button !== 0) return;
  // Keeps the keyboard in the message box and selects no text.
  event.preventDefault();
  const target: HTMLElement = event.currentTarget;
  const { pointerId, clientX, clientY } = event;
  target.setPointerCapture(pointerId);
  const ends = new AbortController();
  const follow = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    if (next.type !== "lostpointercapture") onMove(next.clientX - clientX, next.clientY - clientY);
    if (next.type === "pointermove") return;
    ends.abort();
    onEnd(next.type === "pointerup");
  };
  for (const type of ["pointermove", "pointerup", "lostpointercapture"] as const) {
    target.addEventListener(type, follow, { signal: ends.signal });
  }
}

const isControl = (target: EventTarget) =>
  target instanceof Element && target.closest("button, a, input, [role='tab']") !== null;

/** Size, place and split of the large question window, the same for every question on this computer. */
export function useQuestionWindow() {
  const viewport = useViewportSize();
  const titleBarHeight = useNativeTitlebarHeight();
  const [saved, setSaved] = useLocalStorage(STORAGE_KEY, STANDARD, Saved);
  const [dragged, setDragged] = useState<Partial<typeof Saved.Type> | null>(null);
  const isSheet = viewport.width < SHEET_BELOW;
  const area = questionWindowArea(viewport, titleBarHeight);
  const { box: ownBox, row, column } = { ...saved, ...dragged };
  const box = ownBox === null ? standardBox(area) : fitBox(ownBox, area);
  const sideBySide = !isSheet && box.width >= SIDE_BY_SIDE_FROM;
  const direction = sideBySide ? "row" : "column";
  const ownShare = sideBySide ? row : column;
  const share =
    isSheet || ownShare === null
      ? null
      : fitAnswerShare(ownShare, sideBySide ? box.width : box.height, direction);

  const drag = (
    event: ReactPointerEvent<HTMLElement>,
    changed: (dx: number, dy: number) => Partial<typeof Saved.Type>,
  ) => {
    let last: Partial<typeof Saved.Type> | null = null;
    followPress(
      event,
      (dx, dy) => {
        if (last === null && dx === 0 && dy === 0) return;
        last = changed(dx, dy);
        setDragged(last);
      },
      (kept) => {
        const result = last;
        if (kept && result !== null) setSaved((before) => ({ ...before, ...result }));
        setDragged(null);
      },
    );
  };
  const dragHandle = (handle: BoxHandle) => (event: ReactPointerEvent<HTMLElement>) =>
    drag(event, (dx, dy) => ({ box: dragBox(box, handle, dx, dy, area) }));

  const popupStyle: CSSProperties | undefined = isSheet
    ? undefined
    : {
        position: "absolute",
        gridArea: "auto",
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        maxWidth: "none",
        maxHeight: "none",
        margin: 0,
      };
  const answersStyle: CSSProperties | undefined =
    share === null
      ? undefined
      : sideBySide
        ? { width: share * box.width }
        : { height: share * box.height, maxHeight: "none" };

  return {
    sideBySide,
    /** Keeps the answer box low enough for the answers above it. */
    answerBoxStyle: (hasContext: boolean) =>
      answerBoxStyle(box.height, !hasContext || sideBySide ? 1 : (share ?? 0.6)),
    popupStyle,
    answersStyle,
    topRowProps: isSheet
      ? {}
      : {
          onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
            if (!isControl(event.target)) dragHandle("move")(event);
          },
          onDoubleClick: (event: { readonly target: EventTarget }) => {
            if (!isControl(event.target)) setSaved((before) => ({ ...before, box: null }));
          },
        },
    edges: isSheet ? null : (
      <>
        {HANDLES.map(([handle, className]) => (
          <div
            key={handle}
            aria-hidden
            data-window-edge={handle}
            className={cn("absolute z-20 touch-none", className)}
            onPointerDown={dragHandle(handle)}
          />
        ))}
        <svg
          aria-hidden
          viewBox="0 0 10 10"
          className="pointer-events-none absolute right-0.5 bottom-0.5 z-20 size-2.5 text-foreground/55"
        >
          <path d="M9 1 1 9M9 5 5 9" stroke="currentColor" />
        </svg>
      </>
    ),
    /** The line between text and answers, to stand in the part of the answers. */
    line: isSheet ? null : (
      <div
        aria-hidden
        data-window-line=""
        className={cn(
          "absolute z-10 touch-none",
          sideBySide
            ? "inset-y-0 -start-1 w-2 cursor-col-resize"
            : "inset-x-0 -top-1 h-2 cursor-row-resize",
        )}
        onPointerDown={(event) => {
          const answers = event.currentTarget.parentElement;
          if (answers === null) return;
          const { width, height } = answers.getBoundingClientRect();
          // The answers stand at the other side in a right-to-left question.
          const sign = getComputedStyle(answers).direction === "rtl" ? 1 : -1;
          drag(event, (dx, dy) =>
            sideBySide
              ? { row: fitAnswerShare((width + sign * dx) / box.width, box.width, "row") }
              : { column: fitAnswerShare((height - dy) / box.height, box.height, "column") },
          );
        }}
        onDoubleClick={() => setSaved((before) => ({ ...before, [direction]: null }))}
      />
    ),
  };
}
