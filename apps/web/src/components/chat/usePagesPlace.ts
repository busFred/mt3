import { useLayoutEffect, useState } from "react";

import { observeResize } from "~/lib/observeResize";
import type { ChatCanvasStore } from "./canvasStore";
import { resolveChatColumns } from "./chatColumns";
import { useChatColumnsRequest } from "./chatColumnsStore";

/** Too narrow for both: the page covers its chat. */
export const PAGES_COVER = 1;

/**
 * How many columns the room of a chat and its page is split into, where the page takes the last
 * one, or `PAGES_COVER`. Null without a page, and until the chat is measured.
 */
export function usePagesPlace(
  area: HTMLElement | null,
  { chatKey, store, isOpen }: { chatKey: string; store: ChatCanvasStore; isOpen: boolean },
): number | null {
  const { columns, fit, lineWidth, minLineWidth, whenNarrow } = useChatColumnsRequest(chatKey);
  const [place, setPlace] = useState<number | null>(null);
  if (!isOpen && place !== null) setPlace(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only layout knows how many columns fit beside each other, and it must know before paint
  useLayoutEffect(() => {
    if (!area || !isOpen) return;
    const measure = () => {
      const { columns: letters, maxChatWidth, padding } = store.getState().measurements;
      if (!letters || !(letters.charWidth > 0) || area.clientWidth === 0) return;
      const room = {
        available: area.clientWidth - 2 * padding,
        charWidth: letters.charWidth,
        presetWidth: maxChatWidth,
        gap: 2 * padding,
      };
      const asked = { columns, fit, lineWidth, minLineWidth, filled: null };
      const { maxCount } = resolveChatColumns({
        ...room,
        request: { ...asked, whenNarrow: "fewer" },
      });
      const { fullCount } = resolveChatColumns({ ...room, request: { ...asked, whenNarrow } });
      setPlace(maxCount < 2 ? PAGES_COVER : Math.max(2, fullCount));
    };
    measure();
    const stopSizes = observeResize([area], measure);
    const stopLetters = store.subscribe(measure);
    return () => {
      stopSizes();
      stopLetters();
    };
  }, [area, isOpen, store, columns, fit, lineWidth, minLineWidth, whenNarrow]);
  return isOpen ? place : null;
}
