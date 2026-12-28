import { useLayoutEffect, type RefObject } from "react";
import { observeResize } from "~/lib/observeResize";

const PARTS = "[data-card-part]";
/** What a card's scrolling parts keep when the chat is too low for everything in it. */
const LEAST_ROOM = 128;

const partsHeight = (card: Element) =>
  Array.from(card.querySelectorAll(PARTS)).reduce(
    (sum, part) => sum + part.getBoundingClientRect().height,
    0,
  );

/** The height that a question card in this overlay gives up before anything beside it has to. */
export const cardSlack = (overlay: Element | null | undefined) => {
  const card = overlay?.querySelector("[data-question-card]");
  return card ? Math.max(0, Math.floor(partsHeight(card)) - LEAST_ROOM) : 0;
};

const cardRoom = (canvas: number, overlay: number, parts: number) =>
  Math.max(LEAST_ROOM, Math.floor(canvas - (overlay - parts)));

/** Keeps a card within the chat, which a terminal below or a long message makes lower. */
export function useCardRoom(cardRef: RefObject<HTMLElement | null>, shown: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the chat and the composer around the card before paint
  useLayoutEffect(() => {
    const card = cardRef.current;
    const canvas = card?.closest("[data-chat-canvas]");
    const overlay = card?.closest("[data-chat-composer-overlay]");
    if (!shown || !card || !canvas || !overlay) return;
    const measure = () => {
      const room = cardRoom(
        canvas.clientHeight,
        overlay.getBoundingClientRect().height,
        partsHeight(card),
      );
      card.style.setProperty("--card-room", `${room}px`);
    };
    measure();
    return observeResize([canvas, overlay], measure);
  }, [cardRef, shown]);
}

/** Zero once the person has set a height themselves while the box was growing. */
export const COMPOSER_GROW = "--composer-grow";

/** While a question waits folded, a long message grows into the room that its card left. */
export function useFoldedCardRoom(surfaceRef: RefObject<HTMLElement | null>, folded: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the chat and the composer around the text before paint
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const editor = surface?.querySelector(".composer-tiptap");
    const canvas = surface?.closest("[data-chat-canvas]");
    const overlay = surface?.closest("[data-chat-composer-overlay]");
    if (!folded || !surface || !editor || !canvas || !overlay) return;
    const measure = () => {
      const others = overlay.getBoundingClientRect().height - editor.getBoundingClientRect().height;
      const room = Math.max(LEAST_ROOM, Math.floor(canvas.clientHeight - others) - LEAST_ROOM);
      surface.style.setProperty("--composer-most", `min(${room}px, 60dvh)`);
    };
    measure();
    const stop = observeResize([canvas, overlay], measure);
    return () => {
      stop();
      surface.style.removeProperty("--composer-most");
      surface.style.removeProperty(COMPOSER_GROW);
    };
  }, [surfaceRef, folded]);
}
