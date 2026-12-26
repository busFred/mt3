import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { Tooltip, TooltipPopup } from "../ui/tooltip";
import { usePlainMessageActions } from "./plainMessageActions";

const ARMED_MS = 4_000;

const isPressKey = ({ key }: KeyboardEvent) => key === "Enter" || key === " ";

/**
 * A button that stops or removes: the first click only asks, the second one within four seconds does
 * it. `target` names what it acts on, so an armed button never acts on what took its place.
 * Spread `buttonProps` on the button, and put a `SecondClickHint` beside it.
 */
export function useSecondClick(target: string | null, onConfirm: () => void) {
  const plain = usePlainMessageActions();
  const asks = useClientSettings((settings) => settings.stopNeedsSecondClick) && plain;
  const [asked, setAsked] = useState<{ target: string | null; button: HTMLElement } | null>(null);
  // A key that went down on another button comes up, or repeats, here after the focus moved.
  const keyBeganHere = useRef(false);
  if (asked !== null && (!asks || asked.target !== target)) setAsked(null);
  const button = asked?.button ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer and window listeners that take the question back
  useEffect(() => {
    const view = button?.ownerDocument.defaultView;
    if (!button || !view) return;
    const forget = () => setAsked(null);
    const timeout = view.setTimeout(forget, ARMED_MS);
    const onPointerDown = (event: PointerEvent) => {
      if (!button.contains(event.target as Node)) forget();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      forget();
    };
    view.addEventListener("pointerdown", onPointerDown, true);
    view.addEventListener("keydown", onKeyDown, true);
    return () => {
      view.clearTimeout(timeout);
      view.removeEventListener("pointerdown", onPointerDown, true);
      view.removeEventListener("keydown", onKeyDown, true);
    };
  }, [button]);
  return {
    asks,
    armed: asked !== null,
    button,
    buttonProps: {
      onKeyDown: (event: KeyboardEvent) => {
        if (!isPressKey(event)) return;
        if (!event.repeat) keyBeganHere.current = true;
        else if (event.key === "Enter" || !keyBeganHere.current) event.preventDefault();
      },
      onKeyUp: (event: KeyboardEvent) => {
        if (!isPressKey(event)) return;
        if (!keyBeganHere.current) event.preventDefault();
        keyBeganHere.current = false;
      },
      onBlur: (_event: FocusEvent) => {
        keyBeganHere.current = false;
        setAsked(null);
      },
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (asked !== null) {
          setAsked(null);
          onConfirm();
          // The later clicks of a double click were meant for what stood here before.
        } else if (event.detail <= 1) {
          if (asks) setAsked({ target, button: event.currentTarget });
          else onConfirm();
        }
      },
    },
  };
}

/** Says at once, without hovering, that the first click did nothing yet. */
export function SecondClickHint({
  second,
  children,
}: {
  readonly second: ReturnType<typeof useSecondClick>;
  readonly children: string;
}) {
  if (!second.asks) return null;
  return (
    <>
      <span role="status" className="sr-only">
        {second.armed ? children : ""}
      </span>
      <Tooltip open={second.armed} disableHoverablePopup>
        <TooltipPopup anchor={second.button} describesTrigger={false} align="end">
          {children}
        </TooltipPopup>
      </Tooltip>
    </>
  );
}
