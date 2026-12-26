import {
  type ComponentProps,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { Button, InlineButton } from "../ui/button";
import { MenuItem } from "../ui/menu";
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
      "data-asks": asked === null ? undefined : "",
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
  align = "end",
  children,
}: {
  readonly second: ReturnType<typeof useSecondClick>;
  readonly align?: "start" | "end" | undefined;
  readonly children: string;
}) {
  if (!second.asks) return null;
  return (
    <>
      <span role="status" className="sr-only start-0">
        {second.armed ? children : ""}
      </span>
      <Tooltip open={second.armed} disableHoverablePopup>
        <TooltipPopup anchor={second.button} describesTrigger={false} align={align}>
          {children}
        </TooltipPopup>
      </Tooltip>
    </>
  );
}

interface HarmProps {
  /** What it acts on: once this changes, the first click no longer counts. */
  readonly target: string;
  readonly hint: string;
  /** The edge of the button the hint keeps to. */
  readonly hintAlign?: "start" | "end";
  readonly onConfirm: () => void;
}

/** A button that asks first; `variant` is its look where one click is enough. */
export function HarmButton({
  target,
  hint,
  hintAlign,
  onConfirm,
  variant = "default",
  title,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> & HarmProps) {
  const second = useSecondClick(target, onConfirm);
  const rest = variant === "outline" ? "destructive-outline" : "harm";
  return (
    <>
      <Button
        {...props}
        {...(second.asks ? second.buttonProps : { onClick: onConfirm })}
        title={second.armed ? undefined : title}
        variant={second.armed ? "harm-armed" : second.asks ? rest : variant}
      />
      <SecondClickHint second={second} align={hintAlign}>
        {hint}
      </SecondClickHint>
    </>
  );
}

/** `HarmButton` for a word in a line of text. */
export function HarmInlineButton({
  target,
  hint,
  hintAlign,
  onConfirm,
  tone,
  ...props
}: Omit<ComponentProps<typeof InlineButton>, "onClick"> & HarmProps) {
  const second = useSecondClick(target, onConfirm);
  return (
    <>
      <InlineButton
        {...props}
        {...(second.asks ? second.buttonProps : { onClick: onConfirm })}
        tone={second.armed ? "harm-armed" : second.asks ? "harm" : tone}
      />
      <SecondClickHint second={second} align={hintAlign}>
        {hint}
      </SecondClickHint>
    </>
  );
}

/** `HarmButton` for a row of a menu, which stays open for the second click. */
export function HarmMenuItem({
  target,
  hint,
  onConfirm,
  hintAlign,
  variant = "default",
  ...props
}: Omit<ComponentProps<typeof MenuItem>, "onClick" | "closeOnClick"> & HarmProps) {
  const second = useSecondClick(target, onConfirm);
  const { onKeyDown } = second.buttonProps;
  return (
    <>
      <MenuItem
        {...props}
        closeOnClick={!second.asks || second.armed}
        variant={second.armed ? "harm-armed" : second.asks ? "harm" : variant}
        {...(second.asks
          ? {
              ...second.buttonProps,
              onKeyDown: (event: KeyboardEvent) => {
                onKeyDown(event);
                // A menu row acts when Space goes down, so a held Space would be the second click.
                if (event.repeat && event.key === " ") event.preventDefault();
              },
            }
          : { onClick: onConfirm })}
      />
      <SecondClickHint second={second} align={hintAlign}>
        {hint}
      </SecondClickHint>
    </>
  );
}
