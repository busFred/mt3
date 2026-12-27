import {
  type ComponentProps,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { type InfoPoints, InfoText } from "./ui/info-tip";
import { Tooltip, TooltipPopup } from "./ui/tooltip";

/** How long the mouse has to rest, or the keyboard to stay, before the hint opens. */
const REST_MS = 700;
/** Keeps the hint clear of the mouse pointer, which hangs below the point it stands for. */
const POINTER_HEIGHT = 18;

interface HintPlace {
  readonly document: Document;
  readonly rect: DOMRect;
}

/**
 * A row with a classic hint: it opens where the mouse comes to rest, and goes with the next click,
 * key or scroll, or when the mouse leaves. Without `info` it is a plain `div`.
 */
export function HintRow({
  info,
  children,
  ...props
}: Omit<ComponentProps<"div">, keyof ReturnType<typeof useRestHint>["handlers"]> & {
  readonly info: InfoPoints | undefined;
}) {
  const { place, handlers } = useRestHint();
  if (!info) return <div {...props}>{children}</div>;
  return (
    <div {...props} {...handlers}>
      {children}
      <Tooltip open={place !== null} disableHoverablePopup>
        <TooltipPopup
          side="bottom"
          align="start"
          anchor={place === null ? undefined : { getBoundingClientRect: () => place.rect }}
          instantPosition
          describesTrigger={false}
        >
          <InfoText info={info} />
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

function useRestHint() {
  const [place, setPlace] = useState<HintPlace | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const used = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a scroll anywhere moves the row away under an open hint
  useEffect(() => {
    if (place === null) return;
    const close = () => setPlace(null);
    place.document.addEventListener("scroll", close, true);
    return () => place.document.removeEventListener("scroll", close, true);
  }, [place]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a waiting timer must not outlive the row
  useEffect(() => () => clearTimeout(timer.current), []);

  const dismiss = () => {
    clearTimeout(timer.current);
    if (place !== null) setPlace(null);
  };
  const openLater = (row: Element, rect: () => DOMRect) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const { ownerDocument } = row;
      // An open menu of the row, or a hint of the button under the mouse, comes first.
      if (row.querySelector('[aria-expanded="true"][aria-haspopup]')) return;
      if (ownerDocument.querySelector("[data-slot=tooltip-popup]")) return;
      setPlace({ document: ownerDocument, rect: rect() });
    }, REST_MS);
  };

  const handlers = {
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse" || used.current || place !== null) return;
      const row = event.currentTarget;
      // Menus of the row are elsewhere on the page, but their events come here too.
      if (!row.contains(event.target as Node)) return;
      const { clientX, clientY } = event;
      openLater(row, () => new DOMRect(clientX, clientY, 0, POINTER_HEIGHT));
    },
    onPointerLeave: () => {
      used.current = false;
      dismiss();
    },
    onPointerDown: () => {
      used.current = true;
      dismiss();
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const row = event.currentTarget;
      const target = event.target;
      if (target === row || !row.contains(target)) return;
      if (target.matches("input, textarea") || !target.matches(":focus-visible")) return;
      openLater(row, () => row.getBoundingClientRect());
    },
    onBlur: dismiss,
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (place !== null && event.key === "Escape") event.stopPropagation();
      dismiss();
    },
  };

  return { place, handlers };
}
