import * as Schema from "effect/Schema";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { useState } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useViewportSize } from "../../hooks/useViewportSize";

const Size = Schema.Struct({ width: Schema.Finite, height: Schema.Finite });
type Size = typeof Size.Type;
const SavedSize = Schema.NullOr(Size);

const SMALLEST: Size = { width: 280, height: 48 };
/** What stays free beside the popup, and above and below its text for the two rows of buttons. */
const AROUND: Size = { width: 32, height: 136 };

/** Null is the size that follows from the text. */
export function fitCommentSize(
  size: Size,
  room: { readonly width: number; readonly height: number },
): Size {
  const fit = (side: keyof Size) =>
    Math.round(Math.max(SMALLEST[side], Math.min(size[side], room[side] - AROUND[side])));
  return { width: fit("width"), height: fit("height") };
}

/** The width of the popup and the height of the text in a comment on a quote, the same for every quote on this computer. */
export function useCitationCommentSize() {
  const viewport = useViewportSize();
  const [saved, setSaved] = useLocalStorage("t3code:citation-comment-size:v1", null, SavedSize);
  const [dragged, setDragged] = useState<Size | null>(null);
  const chosen = dragged ?? saved;

  const drag = (event: ReactPointerEvent<HTMLElement>, popup: HTMLElement, text: HTMLElement) => {
    if (event.button !== 0) return;
    // Keeps the keyboard in the text.
    event.preventDefault();
    const handle: HTMLElement = event.currentTarget;
    const { pointerId, clientX, clientY } = event;
    const { left, width } = popup.getBoundingClientRect();
    const { top, height } = text.getBoundingClientRect();
    const start = { width, height };
    const room = { width: viewport.width - left + 16, height: viewport.height - top + 80 };
    let last: Size | null = null;
    handle.setPointerCapture(pointerId);
    const ends = new AbortController();
    const follow = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (next.type === "pointermove") {
        const wanted = {
          width: start.width + next.clientX - clientX,
          height: start.height + next.clientY - clientY,
        };
        setDragged((last = fitCommentSize(wanted, room)));
        return;
      }
      ends.abort();
      if (last !== null && next.type === "pointerup") setSaved(last);
      setDragged(null);
    };
    for (const type of ["pointermove", "pointerup", "lostpointercapture"] as const) {
      handle.addEventListener(type, follow, { signal: ends.signal });
    }
  };

  const size = chosen && fitCommentSize(chosen, viewport);
  return {
    style: size
      ? ({
          width: size.width,
          "--comment-height": `${size.height}px`,
          // The popup would run after the pointer.
          transition: dragged ? "none" : undefined,
        } as CSSProperties)
      : undefined,
    drag,
    reset: () => setSaved(null),
  };
}
