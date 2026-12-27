import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useRef, type CSSProperties, type RefObject } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { isPressMove } from "~/lib/pressPointer";
import { cardSlack } from "./cardRoom";

const HEIGHT = "--composer-height";
const Height = Schema.NullOr(Schema.Number);
const LEAST_HEIGHT = 54;
const SURFACE = "[data-chat-composer-main-surface]";
const STEP = 24;

const css = (height: number) => `min(${height}px, 60dvh)`;

/** The height the user gave the message box; null grows with the text. */
export const useComposerHeight = () => useLocalStorage("t3code:composer-height:v1", null, Height);

export const composerHeightStyle = (height: number | null): CSSProperties | undefined =>
  height === null ? undefined : ({ [HEIGHT]: css(height) } as CSSProperties);

/** The message box can take what the chat and a question card above it have left, never the terminal's room. */
const clampComposerHeight = (
  height: number,
  now: { readonly editor: number; readonly free: number; readonly window: number },
) =>
  Math.round(
    Math.max(
      // A terminal pulled up can leave it lower.
      Math.min(LEAST_HEIGHT, now.editor),
      Math.min(height, now.window * 0.6, now.editor + Math.max(0, now.free)),
    ),
  );

function measure(surface: HTMLElement) {
  const editor = surface.querySelector(".composer-tiptap")?.getBoundingClientRect().height ?? 0;
  const canvas = surface.closest("[data-chat-canvas]")?.clientHeight;
  const overlay = surface.closest("[data-chat-composer-overlay]");
  return {
    editor,
    free:
      canvas === undefined || !overlay
        ? 0
        : canvas - overlay.getBoundingClientRect().height + cardSlack(overlay),
    window: surface.ownerDocument.defaultView?.innerHeight ?? 0,
  };
}

const oneLine = (editor: Element) => {
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(editor);
  return Math.ceil(
    Number.parseFloat(lineHeight) +
      Number.parseFloat(paddingTop) +
      Number.parseFloat(paddingBottom),
  );
};

/** What the message box of a chat can give to the terminal that is pulled up below it. */
export function composerRoom(column: HTMLElement | null) {
  const surface = column?.querySelector("[data-composer-resize]")?.closest<HTMLElement>(SURFACE);
  const editor = surface?.querySelector(".composer-tiptap");
  if (!surface || !editor) return null;
  const from = Math.round(editor.getBoundingClientRect().height);
  const chosen = surface.style.getPropertyValue(HEIGHT);
  const show = (height: number | null) =>
    height === null
      ? surface.style.setProperty(HEIGHT, chosen)
      : surface.style.setProperty(HEIGHT, css(height));
  let height: number | null = null;
  return {
    most: Math.max(0, from - oneLine(editor)),
    /** Makes the box this much lower than it was at first. */
    give: (room: number) => {
      const next = room > 0 ? from - room : null;
      if (next === height) return;
      height = next;
      show(height);
    },
    /** The height it ends with; null when it has its first one again. */
    height: () => height,
  };
}

export function ComposerResizeHandle({
  surfaceRef,
  height,
  onHeight,
}: {
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly height: number | null;
  readonly onHeight: (height: number | null) => void;
}) {
  const gt = useGT();
  const drag = useRef<{
    readonly pointerId: number;
    readonly pointerType: string;
    readonly startY: number;
    readonly from: ReturnType<typeof measure>;
    height: number | null;
  } | null>(null);
  const finish = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    if (current.height !== null) onHeight(current.height);
  };
  return (
    <div
      role="separator"
      data-composer-resize=""
      tabIndex={0}
      aria-label={gt`Resize the message box`}
      aria-orientation="horizontal"
      {...(height === null ? {} : { "aria-valuenow": height })}
      className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none select-none outline-none before:absolute before:inset-x-0 before:top-1 before:h-0.5 hover:before:bg-primary focus-visible:before:bg-primary active:before:bg-primary pointer-coarse:hidden"
      onPointerDown={(event) => {
        const surface = surfaceRef.current;
        if (event.button !== 0 || !surface) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          startY: event.clientY,
          from: measure(surface),
          height: null,
        };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || !isPressMove(current, event)) return;
        if (current.height === null && event.clientY === current.startY) return;
        current.height = clampComposerHeight(
          current.from.editor + current.startY - event.clientY,
          current.from,
        );
        surfaceRef.current?.style.setProperty(HEIGHT, css(current.height));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        surfaceRef.current?.style.removeProperty(HEIGHT);
        onHeight(null);
      }}
      onKeyDown={(event) => {
        const surface = surfaceRef.current;
        if (!surface || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        const now = measure(surface);
        onHeight(clampComposerHeight(now.editor + (event.key === "ArrowUp" ? STEP : -STEP), now));
      }}
    />
  );
}
