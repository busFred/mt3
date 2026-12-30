import { createContext, use, useEffect, useState } from "react";
import { createStore, type StoreApi, useStore } from "zustand";

import { listenInAppWindows } from "~/lib/appWindows";

const createClickedRow = () => createStore<string | null>(() => null);

/** The row of the list that the last click in the app was on, by its `data-sidebar-row`. */
export const ClickedRowContext = createContext<StoreApi<string | null>>(createClickedRow());

/** Whether the open session's row still has the click. No other row renders for a click. */
export const useIsClickedRow = (rowKey: string, isOpen: boolean): boolean =>
  useStore(use(ClickedRowContext), (clicked) => isOpen && clicked === rowKey);

const rowUnder = (target: Element) => target.closest<HTMLElement>("[data-sidebar-row]");

/** Follows the clicks for the list in `view`. The focus says nothing: opening a session moves it. */
export function useClickedRow(view: Window, openRowKey: string | null, isEnabled: boolean) {
  const [clickedRow] = useState(createClickedRow);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to clicks in every window of the app
  useEffect(() => {
    if (!isEnabled) return;
    const note = (rowKey: string | null) => clickedRow.setState(rowKey);
    const onClick = (event: MouseEvent) => {
      // A key that presses a button sends a click without a count. A menu belongs to its row.
      const target = event.target as Element;
      if (event.detail === 0 || event.button === 2 || target.closest('[role="menu"]')) return;
      const row = rowUnder(target);
      const arrow = target.closest<HTMLElement>("[data-sidebar-action-for]");
      if (arrow && arrow.dataset.sidebarActionFor === clickedRow.getState()) return;
      note(event.shiftKey ? null : (row?.dataset.sidebarRow ?? null));
    };
    // Known by its press, as the menu it opens can get the release. On a row it opens nothing else.
    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 2 && !rowUnder(event.target as Element)) note(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as Element;
      if ((event.key === "Enter" || event.key === " ") && rowUnder(target) === target)
        note((target as HTMLElement).dataset.sidebarRow ?? null);
    };
    const onOtherWindow = (event: Event) => {
      if (event.currentTarget !== view && (event as MouseEvent).detail > 0) note(null);
    };
    // A click in a page inside the app only takes the focus from the window around it.
    const onBlur = (event: Event) => {
      const focused = (event.currentTarget as Window).document.activeElement;
      if (focused?.matches("iframe, webview") && focused.matches(":hover")) note(null);
    };
    // Below the document, where a drag stops the click that ends it.
    const page = view.document.documentElement;
    page.addEventListener("click", onClick, true);
    page.addEventListener("auxclick", onClick, true);
    page.addEventListener("pointerdown", onPointerDown, true);
    page.addEventListener("keydown", onKeyDown, true);
    const stopOthers = listenInAppWindows("click", onOtherWindow, { capture: true });
    const stopBlur = listenInAppWindows("blur", onBlur);
    return () => {
      page.removeEventListener("click", onClick, true);
      page.removeEventListener("auxclick", onClick, true);
      page.removeEventListener("pointerdown", onPointerDown, true);
      page.removeEventListener("keydown", onKeyDown, true);
      stopOthers();
      stopBlur();
    };
  }, [clickedRow, isEnabled, view]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a session left by a shortcut or a link comes back without a click
  useEffect(
    () => () => {
      if (clickedRow.getState() === openRowKey) clickedRow.setState(null);
    },
    [clickedRow, openRowKey],
  );
  return clickedRow;
}
