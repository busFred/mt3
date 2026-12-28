import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowUpIcon, ChevronRightIcon, GripHorizontalIcon } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { SidebarMenu, useSidebarVisibility } from "../ui/sidebar";
import { InfoText } from "../ui/info-tip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FrameBarButtons, ListButton, TerminalButton } from "./FrameBarButtons";
import { useFrameBar } from "./frameBarContext";
import { ListPeek } from "./ListPeek";
import { useWaitingCount } from "./waitingCount";

const UNFOLD_AFTER_MS = 100;
const FOLD_AFTER_MS = 400;
const KEY_STEP = 0.05;
const DRAG_FROM_PX = 4;

const inTrack = (place: number) => Math.max(0, Math.min(1, place));

/** Where the user put it: 0 at the top of the window's edge, 1 above the terminal's row. */
function useHandlePlace() {
  const [saved, save] = useLocalStorage("t3code:frame-bar-handle-place", 1, Schema.Finite);
  const [dragged, setDragged] = useState<number | null>(null);
  const press = useRef<{ y: number; place: number; room: number } | null>(null);
  const wasDragged = useRef(false);
  const place = inTrack(dragged ?? saved);
  const end = () => {
    press.current = null;
    if (dragged === null) return;
    save(dragged);
    setDragged(null);
  };
  return {
    place,
    move: (by: number) => save(inTrack(place + by)),
    reset: () => save(1),
    drag: {
      onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
        const bar = event.currentTarget;
        wasDragged.current = false;
        // A menu of the bar is drawn elsewhere, and only its events pass through here.
        if (event.button !== 0 || !(event.target instanceof Node) || !bar.contains(event.target))
          return;
        const room = (bar.parentElement?.clientHeight ?? 0) - bar.offsetHeight;
        press.current = { y: event.clientY, place, room };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const from = press.current;
        if (from === null || from.room <= 0) return;
        if (event.buttons === 0) return end();
        if (dragged === null) {
          if (Math.abs(event.clientY - from.y) < DRAG_FROM_PX) return;
          wasDragged.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setDragged(inTrack(from.place + (event.clientY - from.y) / from.room));
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      // The button it was dragged by does nothing.
      onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
        if (!wasDragged.current) return;
        wasDragged.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}

/** Stands in for the hidden session list's bar. It floats, and the user moves it along the edge. */
export function FrameBarHandle() {
  const isListVisible = useSidebarVisibility();
  return (
    <>
      <ListPeek />
      {isListVisible ? null : <Handle />}
    </>
  );
}

function Handle() {
  const gt = useGT();
  const view = useOwnerWindow();
  const { fresh, update, status, popup } = useFrameBar();
  const waiting = useWaitingCount();
  const [isPointedAt, setPointedAt] = useState(false);
  const [hasFocus, setFocus] = useState(false);
  const timer = useRef(0);
  const bar = useRef<HTMLDivElement>(null);
  const isUnfolded = isPointedAt || hasFocus || popup !== null;
  const point = (at: boolean) => {
    view.clearTimeout(timer.current);
    timer.current = view.setTimeout(() => setPointedAt(at), at ? UNFOLD_AFTER_MS : FOLD_AFTER_MS);
  };
  const unfoldWithFocus = () => {
    flushSync(() => setFocus(true));
    bar.current?.querySelector("button")?.focus({ preventScroll: true });
  };
  const label =
    status === null ? gt`Session list, settings, usage, notices and terminal` : status.label;
  const hasMark = waiting > 0 || fresh > 0 || update.isReady || status !== null;
  const { place, move, reset, drag } = useHandlePlace();
  const moveByKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowUp" ? -KEY_STEP : event.key === "ArrowDown" ? KEY_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    move(step);
  };
  return (
    // At the left in every language, where the list and its button are.
    <div data-frame-bar-track="" className="pointer-events-none absolute top-0 left-0 z-46 w-0">
      <div
        className="pointer-events-auto absolute left-0 w-max touch-none"
        style={{ top: `${place * 100}%`, transform: `translateY(${-place * 100}%)` }}
        {...drag}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") point(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") point(false);
        }}
        onFocus={(event) => {
          if (event.target.matches(":focus-visible")) setFocus(true);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || popup !== null) return;
          event.preventDefault();
          view.clearTimeout(timer.current);
          setPointedAt(false);
          setFocus(false);
        }}
      >
        {isUnfolded ? (
          <div
            ref={bar}
            className="border border-l-0 border-border bg-sidebar p-0.5 text-sidebar-foreground shadow-md"
          >
            <SidebarMenu aria-label={label}>
              <ListButton along="column" />
              <FrameBarButtons along="column" />
              <TerminalButton along="column" />
            </SidebarMenu>
            <SharedTooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={gt`Move these buttons up or down`}
                  className="flex h-3 w-full cursor-grab items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
                  onKeyDown={moveByKey}
                  onDoubleClick={reset}
                />
              }
              label={
                <InfoText info={gt`Drag to move it along the edge. Double-click puts it back.`} />
              }
              side="right"
            >
              <GripHorizontalIcon className="size-3 text-muted-foreground" />
            </SharedTooltipTrigger>
          </div>
        ) : (
          <button
            type="button"
            aria-label={label}
            aria-expanded={false}
            className="relative grid h-11.5 w-2.75 cursor-pointer place-items-center border border-l-0 border-border bg-sidebar text-sidebar-foreground"
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) unfoldWithFocus();
            }}
            onClick={unfoldWithFocus}
          >
            {status !== null && !status.failed ? (
              <ArrowUpIcon className="size-2.5" />
            ) : (
              <ChevronRightIcon className="size-2.5" />
            )}
            {hasMark ? (
              <span
                aria-hidden
                data-frame-bar-mark=""
                className={cn(
                  "absolute -top-1 left-0 size-2 forced-color-adjust-none",
                  status?.failed ? "bg-destructive" : waiting > 0 ? "bg-attention" : "bg-notice",
                )}
              />
            ) : null}
          </button>
        )}
      </div>
    </div>
  );
}
