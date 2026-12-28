import { useEffect, useRef } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { useSidebar } from "../ui/sidebar";

const REST_MS = 250;
const LEAVE_MS = 400;

/** Slides the hidden list over the page once the mouse rests, and forgets it when it only passes. */
export function useRestToPeek() {
  const view = useOwnerWindow();
  const { setPeeking } = useSidebar();
  const timer = useRef(0);
  return {
    onPointerEnter: (event: { readonly pointerType: string; readonly buttons: number }) => {
      if (event.pointerType !== "mouse" || event.buttons !== 0) return;
      view.clearTimeout(timer.current);
      timer.current = view.setTimeout(() => setPeeking(true), REST_MS);
    },
    onPointerLeave: () => view.clearTimeout(timer.current),
  };
}

function LeaveWatch() {
  const view = useOwnerWindow();
  const { setPeeking } = useSidebar();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the page knows where the pointer is and whether something of the list is open
  useEffect(() => {
    const { document } = view;
    const list = document.querySelector<HTMLElement>("[data-app-sidebar]");
    if (list === null) return;
    let timer = 0;
    const stay = () => {
      view.clearTimeout(timer);
      timer = 0;
    };
    const isInUse = () =>
      list.matches(":hover") ||
      list.querySelector("[data-popup-open], input:focus, textarea:focus") !== null ||
      document.querySelector("[role=menu]") !== null;
    const leave = () => {
      if (timer !== 0) return;
      timer = view.setTimeout(() => {
        timer = 0;
        if (!isInUse()) setPeeking(false);
      }, LEAVE_MS);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons !== 0) return;
      if (event.composedPath().includes(list)) stay();
      else leave();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !isInUse()) setPeeking(false);
    };
    document.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", leave);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      stay();
      document.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", leave);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [setPeeking, view]);
  return null;
}

/** At the window's left edge while the list is hidden, and the way back once the list lies there. */
export function ListPeek() {
  const { isMobile, open, isPeeking } = useSidebar();
  const rest = useRestToPeek();
  if (isMobile || open) return null;
  return isPeeking ? (
    <LeaveWatch />
  ) : (
    <div data-list-edge="" className="absolute inset-y-0 left-0 z-45 w-1" {...rest} />
  );
}
