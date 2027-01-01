import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useRef,
} from "react";

import { isMenuFromOpenKey, openContextMenuFromKeyboard } from "../contextMenuSource";
import { keepTabInView } from "../lib/keepTabInView";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";

// Chromium on Linux only suppresses primary-selection paste when the middle mouseup is cancelled.
export function preventMiddleButtonDefault(event: MouseEvent) {
  if (event.button === 1) event.preventDefault();
}

/** A strip item: its button, the way a drag starts from it, and its close button. */
export function TabFrame({
  title,
  selected,
  onShow,
  onDoubleClick,
  onClose,
  onMenu,
  onPointerDown,
  needsYou,
  nameInput = null,
  mark = null,
  style,
  className,
  closeClassName,
  children,
}: {
  title: string;
  selected: boolean;
  onShow: () => void;
  onDoubleClick?: () => void;
  /** Without one it cannot be closed. */
  onClose?: (() => void) | undefined;
  onMenu?: ((event: ReactMouseEvent) => void) | undefined;
  /** Starts the drag of the tab. */
  onPointerDown?: (event: PointerEvent) => void;
  needsYou?: string | undefined;
  /** Takes the place of the button while the user renames the tab. */
  nameInput?: ReactNode;
  mark?: ReactNode;
  style?: CSSProperties | undefined;
  className?: string | undefined;
  closeClassName?: string | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  const menuPressed = useRef(false);
  return (
    <div
      ref={selected ? keepTabInView : undefined}
      data-chat-pane-tab=""
      data-needs-you={needsYou}
      style={style}
      onMouseDown={(event) => preventMiddleButtonDefault(event.nativeEvent)}
      onMouseUp={(event) => preventMiddleButtonDefault(event.nativeEvent)}
      onAuxClick={(event) => {
        if (event.button === 1) onClose?.();
      }}
      onPointerDownCapture={({ button, ctrlKey, pointerType }) => {
        menuPressed.current = button === 2 || ctrlKey || pointerType !== "mouse";
      }}
      onContextMenu={(event) => {
        // Windows sends the menu of a right-click on the title bar to the tab that has the focus.
        const isMeant = menuPressed.current || isMenuFromOpenKey(event.nativeEvent);
        menuPressed.current = false;
        if (!isMeant || !onMenu) return event.preventDefault();
        if (nameInput === null) onMenu(event);
      }}
      className={cn(
        "relative before:pointer-events-none before:absolute before:inset-y-0 before:z-10 before:w-0.5 before:bg-primary data-[chat-pane-insert=before]:before:start-0 data-[chat-pane-insert=after]:before:end-0 [&:not([data-chat-pane-insert])]:before:hidden",
        "group/chat-tab flex min-w-0 max-w-56 shrink-0 items-center rounded-t-md pe-1 text-muted-foreground hover:bg-(--surface-raised)",
        selected &&
          "sticky start-[calc(var(--stuck-tabs,0)*2rem)] end-0 z-5 text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
        className,
      )}
    >
      {nameInput ?? (
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          tabIndex={selected ? 0 : -1}
          onClick={onShow}
          onDoubleClick={onDoubleClick}
          onKeyDown={openContextMenuFromKeyboard}
          onPointerDown={(event) => onPointerDown?.(event.nativeEvent)}
          className="flex h-7 min-w-0 cursor-pointer select-none items-center gap-1.5 rounded-t-md px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          {children}
        </button>
      )}
      {mark}
      {onClose ? (
        <span
          className={cn(
            "flex shrink-0",
            closeClassName,
            !selected &&
              "pointer-fine:opacity-0 group-hover/chat-tab:opacity-100 group-focus-within/chat-tab:opacity-100",
          )}
        >
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Close ${{ title }}`}
            onKeyDown={openContextMenuFromKeyboard}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/** The name of a tab, in italics while the next preview takes its place. */
export function TabTitle({ isPreview, title }: { isPreview: boolean; title: string }) {
  return <span className={cn("truncate", isPreview && "italic")}>{title}</span>;
}

/** The tabs of a strip. The arrow keys, Home and End go between them and show what they reach. */
export function TabList({
  label,
  count,
  selected,
  onShow,
  children,
}: {
  label: string;
  count: number;
  /** The place of the open tab. */
  selected: number;
  onShow: (index: number) => void;
  children: ReactNode;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex shrink-0 gap-0.5"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "tab")
          return;
        const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? count - 1
              : direction
                ? (selected + direction + count) % count
                : -1;
        if (next < 0 || next >= count) return;
        event.preventDefault();
        event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
        onShow(next);
      }}
    >
      {children}
    </div>
  );
}
