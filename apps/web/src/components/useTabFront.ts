import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

import { activeChatTab, type ChatPane, chatTabKey, type PaneTab } from "../chatPaneLayout.logic";
import { closeSmallTabs } from "../chatPaneActions";
import { useChatPaneStore } from "../chatPaneStore";
import { scrollToTab } from "../lib/keepTabInView";
import { useOwnerWindow } from "../lib/ownerWindow";
import { environmentThreadShells } from "../state/threads";
import { nextTabFront, sessionsWithoutTab, smallTabsWithoutWait } from "../tabFront.logic";
import {
  clearTabFront,
  holdTabRows,
  readTabFront,
  setTabFront,
  useTabFrontStore,
} from "../tabFront";
import { useWaitingKeys } from "./frameBar/waitingSessions";
import { useIsSidebarClosed } from "./ui/sidebar";
import { waitingTabKeysAtom } from "./WaitingTabs";

const SLIDE_MS = 150;

/** The user points at the tabs or has the keyboard in them. A clicked tab has the focus too. */
const isRowInUse = (doc: Document) =>
  doc.querySelector("[data-chat-pane-tab-bar]:hover, [data-chat-pane-tabs] :focus-visible") !==
  null;

/** Keeps the tab rows still while `held`. */
export function useHeldTabRows(held: boolean) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an open menu or list shows the tabs in this order
  useEffect(() => (held ? holdTabRows() : undefined), [held]);
}

const tabOfSession = (key: string): PaneTab[] => {
  const threadRef = parseScopedThreadKey(key);
  return threadRef ? [{ kind: "server", threadRef }] : [];
};

/**
 * Brings the tabs that wait for the user to the front of the group's row, and back afterwards. The
 * row `besideListButton` also shows the sessions that wait without a tab, while the list is closed.
 */
export function useTabFront(
  pane: ChatPane,
  strip: RefObject<HTMLElement | null>,
  besideListButton: boolean,
) {
  const view = useOwnerWindow();
  const { id, tabs } = pane;
  const active = activeChatTab(pane);
  const activeTabKey = active && chatTabKey(active);
  const waiting = useAtomValue(waitingTabKeysAtom);
  const waitedFor = useAtomValue(environmentThreadShells.threadShellsAtom, (threads) =>
    smallTabsWithoutWait(pane, waiting.split("\n"), threads).join("\n"),
  );
  const isListClosed = useIsSidebarClosed();
  const listed = useWaitingKeys();
  const withoutTab = useChatPaneStore((state) =>
    besideListButton && isListClosed && listed !== ""
      ? sessionsWithoutTab(listed.split("\n"), state).join("\n")
      : "",
  );
  const front = useTabFrontStore((state) => state.front[id]);
  const shownWithoutTab = useTabFrontStore((state) => state.withoutTab[id]);
  const before = useRef<{ front: readonly string[]; places: Map<Element, number> } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the pointer and the keyboard decide when the row may change, and only the page knows where they are
  useLayoutEffect(() => {
    const added = withoutTab.split("\n").flatMap(tabOfSession);
    const shown = new Set([...tabs, ...added].map(chatTabKey));
    const next = nextTabFront({
      waiting: waiting.split("\n").filter((key) => shown.has(key)),
      activeTabKey,
      front: front ?? [],
    });
    if (
      waitedFor === "" &&
      front?.length === next.length &&
      next.every((key, index) => key === front[index]) &&
      shownWithoutTab?.length === added.length &&
      added.every((tab, index) => chatTabKey(tab) === chatTabKey(shownWithoutTab[index]!))
    )
      return;
    const settle = () => {
      if (front !== undefined) {
        if (useTabFrontStore.getState().holds > 0 || isRowInUse(view.document)) return;
        const tabElements = strip.current?.querySelectorAll("[data-chat-pane-tab]") ?? [];
        before.current = {
          front,
          places: new Map(
            [...tabElements].map((tab) => [tab, tab.getBoundingClientRect().left] as const),
          ),
        };
      }
      setTabFront(id, next, added);
      if (waitedFor !== "") closeSmallTabs(id, waitedFor.split("\n"));
    };
    settle();
    if (readTabFront(id) === next) return;
    let timer: number | undefined;
    // After the event, when the page knows what is under the pointer and has the focus.
    const retry = () => {
      view.clearTimeout(timer);
      timer = view.setTimeout(settle);
    };
    const events = ["pointerover", "pointerout", "focusin", "focusout"] as const;
    for (const event of events) view.document.addEventListener(event, retry, true);
    const stopHolds = useTabFrontStore.subscribe(retry);
    return () => {
      view.clearTimeout(timer);
      for (const event of events) view.document.removeEventListener(event, retry, true);
      stopHolds();
    };
  }, [activeTabKey, front, id, shownWithoutTab, strip, tabs, view, waitedFor, waiting, withoutTab]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls and slides the tabs from where they stood, before the browser paints them
  useLayoutEffect(() => {
    const moved = before.current;
    before.current = null;
    const row = strip.current;
    if (!moved || !row || front === undefined) return;
    const open = row.querySelector<HTMLElement>('[data-chat-pane-tab]:has([aria-selected="true"])');
    if (open) scrollToTab(open);
    if (view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [tab, left] of moved.places) {
      const distance = left - tab.getBoundingClientRect().left;
      if (tab.isConnected && distance !== 0)
        tab.animate([{ transform: `translateX(${distance}px)` }, { transform: "none" }], {
          duration: SLIDE_MS,
          easing: "ease-out",
        });
    }
  }, [front, strip, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a closed group leaves no order behind
  useEffect(() => () => clearTabFront(id), [id]);
}
