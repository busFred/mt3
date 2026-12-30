import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { ColumnsControl } from "../chat/ChatColumnsControl";
import {
  filledChatColumns,
  LINE_WIDTH_SAMPLE,
  PAGE_SHARES,
  resolveChatColumns,
  spanWidth,
} from "../chat/chatColumns";
import {
  readFilledChatColumns,
  setFilledChatColumns,
  useChatColumnsRequest,
  useHasOwnChatColumns,
} from "../chat/chatColumnsStore";
import { MovedBlockNote } from "../chat/TimelineColumns";
import { createPageColumns, type PageColumnsController } from "./pageColumnsController";

/** Wider than in the chat: no line stands between the columns of a page. */
const PAGE_COLUMN_GAP = 40;

/** Where the header of a tab takes the button. Null before it is there; absent where none is. */
export const PageColumnsSlotContext = createContext<HTMLElement | null | undefined>(undefined);

interface PageSize {
  /** The room for all columns. */
  readonly available: number;
  /** One column's width without a choice of columns or line width. */
  readonly laneWidth: number;
  readonly charWidth: number;
}

export interface PageColumnsView {
  readonly controller: PageColumnsController;
  readonly count: number;
  /** The lane of the text while there are several columns, else null. */
  readonly lane: { readonly width: number; readonly start: number } | null;
  /** The line width asked for, in pixels, or null for the page's own. */
  readonly lineWidth: number | null;
  /** Measures a letter; it goes beside the text. */
  readonly probe: ReactNode;
  readonly control: ReactNode;
  readonly notes: ReactNode;
}

/**
 * Splits a page into columns like a chat. `scroller` and `content` are its scrolled box and what
 * that holds; `flows` names the parts of the text that are mounted.
 */
export function usePageColumns({
  pageKey,
  follows,
  scroller,
  content,
  flows,
  keepsPlace,
  laneClassName,
  sidePadding = 0,
  keepsLane = false,
  isSingle = false,
  onLaid,
}: {
  readonly pageKey: string;
  /** The chat whose columns it takes without a choice of its own, or null for the settings. */
  readonly follows: string | null;
  readonly scroller: HTMLElement | null;
  readonly content: HTMLElement | null;
  readonly flows: (content: HTMLElement) => Iterable<Element>;
  readonly keepsPlace: boolean;
  /** Text and width of the page in one column. */
  readonly laneClassName: string;
  /** Beside the text, inside the lane. */
  readonly sidePadding?: number;
  /** One column has the page's own width, unless a line width was chosen for this page. */
  readonly keepsLane?: boolean;
  /** It never splits, as where it is a column itself. */
  readonly isSingle?: boolean;
  /** After each scroll or change of the page in several columns. */
  readonly onLaid?: (controller: PageColumnsController) => void;
}): PageColumnsView {
  const [controller] = useState(createPageColumns);
  const laid = useEffectEvent(() => onLaid?.(controller));
  const asked = useChatColumnsRequest(pageKey, follows);
  const request = isSingle ? { ...asked, columns: 1, fit: false } : asked;
  const hasOwn = useHasOwnChatColumns(pageKey);
  const [size, setSize] = useState<PageSize | null>(null);
  const [probe, setProbe] = useState<HTMLElement | null>(null);
  const resolved = size
    ? resolveChatColumns({
        request,
        available: size.available,
        charWidth: size.charWidth,
        presetWidth: size.laneWidth,
        gap: PAGE_COLUMN_GAP,
      })
    : null;
  const count = resolved?.count ?? 1;
  const isOwnLane = keepsLane && !hasOwn && count === 1;
  const width = resolved?.width ?? 0;
  const start = size ? (size.available - spanWidth(count, width, PAGE_COLUMN_GAP)) / 2 : 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the pane and the text before paint, as only layout knows how many columns fit and how many the text fills
  useLayoutEffect(() => {
    if (!scroller || !content || !probe) return;
    const detach = controller.attach({
      scroller,
      content,
      flows: () => flows(content),
      keepsPlace,
      onLaid: () => laid(),
    });
    const measure = () => {
      if (scroller.clientHeight === 0) return;
      const styles = getComputedStyle(content);
      const paddings =
        Number.parseFloat(styles.paddingInlineStart) + Number.parseFloat(styles.paddingInlineEnd);
      const next = {
        available: Math.max(0, content.clientWidth - paddings - 2 * sidePadding),
        laneWidth: probe.clientWidth - 2 * sidePadding,
        charWidth:
          (probe.firstElementChild?.getBoundingClientRect().width ?? 0) / LINE_WIDTH_SAMPLE.length,
      };
      if (next.available === 0 || !(next.charWidth > 0)) return;
      setSize((known) =>
        known?.available === next.available &&
        known.laneWidth === next.laneWidth &&
        known.charWidth === next.charWidth
          ? known
          : next,
      );
      controller.refresh();
      const filled = filledChatColumns(
        controller.height(),
        controller.step(),
        readFilledChatColumns(pageKey),
        PAGE_SHARES,
      );
      if (filled !== null) setFilledChatColumns(pageKey, filled);
    };
    measure();
    const stop = observeResize([scroller, probe, ...content.children], measure);
    return () => {
      stop();
      detach();
    };
  }, [controller, scroller, content, probe, flows, keepsPlace, pageKey, sidePadding]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the blocks to their columns before paint, once the lane has the width of one
  useLayoutEffect(() => {
    controller.setGeometry(count > 1 ? { count, width, stride: width + PAGE_COLUMN_GAP } : null);
  }, [controller, count, width]);

  const notes = useSyncExternalStore(controller.subscribe, controller.notes);
  return {
    controller,
    count,
    lane: count > 1 ? { width, start } : null,
    lineWidth:
      size === null || request.lineWidth === null || isOwnLane
        ? null
        : Math.ceil(request.lineWidth * size.charWidth),
    probe: (
      <span
        ref={setProbe}
        aria-hidden
        style={{ userSelect: "none", visibility: "hidden", position: "absolute" }}
        className={cn("pointer-events-none block h-0 max-w-none", laneClassName)}
      >
        <span className="absolute whitespace-pre">{LINE_WIDTH_SAMPLE}</span>
      </span>
    ),
    control:
      resolved && size ? (
        <ColumnsControl
          columns={{
            ...resolved,
            ...(isOwnLane && {
              chars: Math.round(Math.min(size.laneWidth, size.available) / size.charWidth),
            }),
            request,
          }}
          chatKey={pageKey}
          page={{ follows }}
        />
      ) : null,
    notes:
      scroller && count > 1 && notes.length > 0
        ? createPortal(
            <div className="sticky bottom-0 h-0">
              {Array.from({ length: count }, (_, column) => (
                <div
                  key={column}
                  data-page-column={column}
                  className="pointer-events-none absolute bottom-0"
                  style={
                    {
                      "--timeline-gap-top": `${controller.gapHeight(column, "top")}px`,
                      "--timeline-gap-foot": `${controller.gapHeight(column, "foot")}px`,
                      height: scroller.clientHeight,
                      width,
                      insetInlineStart: `calc(50% - ${spanWidth(count, width, PAGE_COLUMN_GAP) / 2 - column * (width + PAGE_COLUMN_GAP)}px)`,
                    } as CSSProperties
                  }
                >
                  {notes
                    .filter((note) => note.column === column)
                    .map((note) => (
                      <MovedBlockNote
                        key={note.edge}
                        block={note}
                        onBringBack={controller.bringBack}
                      />
                    ))}
                </div>
              ))}
            </div>,
            scroller,
          )
        : null,
  };
}
