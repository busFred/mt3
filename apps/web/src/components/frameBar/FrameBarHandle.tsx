import { useGT } from "gt-react";
import { ArrowUpIcon, ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { SidebarMenu, useSidebarVisibility } from "../ui/sidebar";
import { FrameBarButtons, TerminalButton } from "./FrameBarButtons";
import { useFrameBar } from "./frameBarContext";

const UNFOLD_AFTER_MS = 100;
const FOLD_AFTER_MS = 400;

/** Holds the place of the hidden session list's bar, in a strip of its own so it covers nothing. */
export function FrameBarHandle() {
  return useSidebarVisibility() ? null : <Handle />;
}

function Handle() {
  const gt = useGT();
  const view = useOwnerWindow();
  const { fresh, update, status, popup } = useFrameBar();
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
  const label = status === null ? gt`Settings, usage, notices and terminal` : status.label;
  const hasMark = fresh > 0 || update.isReady || status !== null;
  return (
    // At the left in every language, where the list and its button are.
    <div className="relative z-46 w-3 shrink-0 bg-background rtl:order-last">
      <div
        className="absolute left-0 bottom-7"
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
              <FrameBarButtons along="column" />
              <TerminalButton along="column" />
            </SidebarMenu>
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
                  status?.failed ? "bg-destructive" : "bg-notice",
                )}
              />
            ) : null}
          </button>
        )}
      </div>
    </div>
  );
}
