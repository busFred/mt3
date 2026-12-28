import {
  chatPaneGeometry,
  focusedChatPane,
  leastChatPanesHeight,
  showsSingleChatPane,
  windowPaneLayout,
} from "../../chatPaneLayout.logic";
import { useChatPaneStore } from "../../chatPaneStore";
import { observeResize } from "../../lib/observeResize";
import { composerRoom } from "../chat/ComposerResizeHandle";

/** On the column of a window that holds its groups and the bar below them, with the window's id. */
const COLUMN = "terminalBarColumn";
/** On the part of the column that is as high as the bar. */
const BAR = "[data-window-terminal-bar]";
/** On a chat, what its header and message box need. */
const RESERVED = "data-chat-reserved-height";

const columnOf = (drawer: HTMLElement | null) =>
  drawer?.closest<HTMLElement>("[data-terminal-bar-column]") ?? null;
const gridOf = (column: HTMLElement) => column.querySelector<HTMLElement>("[data-chat-pane-grid]");

/** The groups of the bar's window as they are now, and how low each may get. */
function readGroups(column: HTMLElement) {
  const grid = gridOf(column);
  const shown = grid !== null && grid.clientHeight > 0;
  const layout = windowPaneLayout(useChatPaneStore.getState(), Number(column.dataset[COLUMN]));
  const size = { width: grid?.clientWidth ?? 0, height: grid?.clientHeight ?? 0 };
  const single = showsSingleChatPane(layout, size);
  const chats = shown
    ? Array.from(grid.querySelectorAll<HTMLElement>("[data-chat-pane]")).flatMap((group) => {
        const chat = group.querySelector<HTMLElement>("[data-chat-column]");
        if (group.hidden || chat === null) return [];
        const reserved = Number(chat.getAttribute(RESERVED));
        return {
          chat,
          paneId: Number(group.dataset.chatPane),
          isMeasured: reserved > 0 || !chat.querySelector("[data-chat-composer-overlay]"),
          least:
            group.offsetHeight -
            chat.clientHeight +
            (chat.querySelector<HTMLElement>("[data-chat-header]")?.offsetHeight ?? 0) +
            reserved,
        };
      })
    : [];
  return {
    /** What the groups and the bar share. */
    space: shown
      ? grid.clientHeight + (column.querySelector<HTMLElement>(BAR)?.offsetHeight ?? 0)
      : column.clientHeight,
    least: leastChatPanesHeight(layout, size),
    chats,
    heightsAt: (height: number): ReadonlyMap<number | undefined, number> =>
      single || layout.root === null
        ? new Map([[focusedChatPane(layout)?.id, height]])
        : new Map(
            chatPaneGeometry(layout.root, { ...size, height }).groups.map(({ pane, rect }) => [
              pane.id,
              rect.height,
            ]),
          ),
  };
}

/** The highest bar that leaves every group its least height and `needOf` each chat. */
function highestBar(
  { space, least, chats, heightsAt }: ReturnType<typeof readGroups>,
  needOf: (chat: (typeof chats)[number]) => number,
) {
  const fits = (height: number) => {
    const heights = heightsAt(height);
    return chats.every((chat) => (heights.get(chat.paneId) ?? 0) >= needOf(chat));
  };
  let low = Math.min(least, space);
  let high = space;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) high = middle;
    else low = middle + 1;
  }
  return Math.max(0, space - low);
}

/** The highest the bar gets by itself. Null while a chat that just opened has not been measured. */
export function readBarRoom(drawer: HTMLElement | null): number | null {
  const column = columnOf(drawer);
  if (column === null) return null;
  const groups = readGroups(column);
  if (groups.chats.some(({ isMeasured }) => !isMeasured)) return null;
  return highestBar(groups, ({ least }) => least);
}

/** For pulling the bar up: the message boxes above give way, from the heights they have now. */
export function startBarDrag(drawer: HTMLElement | null) {
  const column = columnOf(drawer);
  if (column === null) return null;
  const boxes = new Map(
    readGroups(column).chats.map(({ chat, paneId, least }) => [
      paneId,
      { least, box: composerRoom(chat) },
    ]),
  );
  const leastOf = (chat: { readonly paneId: number; readonly least: number }) =>
    boxes.get(chat.paneId)?.least ?? chat.least;
  return {
    /** The highest it gets with every box at its lowest. */
    most: () =>
      highestBar(
        readGroups(column),
        (chat) => leastOf(chat) - (boxes.get(chat.paneId)?.box?.most ?? 0),
      ),
    /** Takes from each box what a bar this high lacks above it. */
    giveTo: (height: number) => {
      const { space, heightsAt } = readGroups(column);
      const heights = heightsAt(space - height);
      for (const [paneId, { least, box }] of boxes) box?.give(least - (heights.get(paneId) ?? 0));
    },
    /** The boxes that end with another height than they had at first. */
    boxHeights: () =>
      [...boxes.values()].flatMap(({ box }) => {
        const height = box?.height() ?? null;
        return box === null || height === null ? [] : [{ boxKey: box.boxKey, height }];
      }),
  };
}

/** Hears of all that changes the bar's room but the groups' own layout. */
export function observeBarRoom(drawer: HTMLElement | null, onChange: () => void): () => void {
  const column = columnOf(drawer);
  if (column === null) return () => {};
  let stopSizes = () => {};
  const observeSizes = () => {
    stopSizes();
    const grid = gridOf(column);
    stopSizes = observeResize(grid ? [column, grid] : column, onChange);
  };
  const { MutationObserver } = column.ownerDocument.defaultView ?? globalThis;
  // Another page of the window comes with other groups, or none.
  const pages = new MutationObserver(observeSizes);
  const boxes = new MutationObserver(onChange);
  observeSizes();
  pages.observe(column, { childList: true });
  boxes.observe(column, { attributeFilter: [RESERVED], subtree: true });
  return () => {
    stopSizes();
    pages.disconnect();
    boxes.disconnect();
  };
}
