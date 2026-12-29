import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@t3tools/contracts/assistantCitations";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type Figure, type PlotFigure, readFigure } from "@t3tools/shared/figure";
import {
  drawFigure,
  type FigureElement,
  figureLatex,
  figureReading,
  figureTable,
} from "@t3tools/shared/figureDrawing";
import {
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "@t3tools/shared/markdownClipboard";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, CopyIcon, Maximize2Icon, QuoteIcon } from "lucide-react";
import {
  type ComponentProps,
  createElement,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  use,
  useRef,
  useState,
} from "react";

import "./FigureBlock.css";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { captureFigureCitation } from "../../lib/assistantTextSelection";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FigureNote } from "./FigureNotes";
import { CardCiteContext } from "./figureContexts";
import { figurePng, measureFigureText } from "./figurePicture";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import { TimelineRowCtx } from "./timelineRowContext";
import { useTimelineRowState } from "./timelineRowState";

type View = "figure" | "table" | "latex";
const NO_NAMES: ReadonlyArray<string> = [];

/** A figure as the agent wrote it, drawn anew for each width. */
export default function FigureBlock({
  source,
  copyMarkdown,
  children,
}: {
  source: string;
  copyMarkdown: string;
  /** The code, shown when it is refused. */
  children: ReactNode;
}) {
  const figure = readFigure(source);
  const rootRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useTimelineRowState<View>(`figure-view:${source}`, "figure");
  const [hidden, setHidden] = useTimelineRowState(`figure-hidden:${source}`, NO_NAMES);
  const [large, setLarge] = useState<number | null>(null);
  if (figure.kind === "refused") {
    return (
      <>
        {children}
        <FigureNote>
          <T>
            Not drawn: <Var>{figure.reason}</Var>
          </T>
        </FigureNote>
      </>
    );
  }
  const shared = { figure, view, setView, hidden: new Set(hidden), setHidden };
  return (
    <div
      ref={rootRef}
      data-markdown-figure=""
      data-markdown-copy={copyMarkdown}
      data-citation-text={citationText(source)}
    >
      <FigureSheet
        {...shared}
        number={null}
        numberOf={() => figureNumber(rootRef.current)}
        onOpenLarge={() => setLarge(figureNumber(rootRef.current))}
      />
      <Dialog open={large !== null} onOpenChange={(open) => (open ? undefined : setLarge(null))}>
        <DialogPopup style={{ maxWidth: 1100 }} bottomStickOnMobile={false}>
          <DialogTitle className="sr-only">
            <T>Figure</T>
          </DialogTitle>
          <div className="min-h-0 overflow-auto p-4 pt-10">
            <FigureSheet {...shared} number={large} numberOf={() => large ?? 1} isLarge />
          </div>
        </DialogPopup>
      </Dialog>
    </div>
  );
}

/** Whole lines, as many as a citation can hold. */
function citationText(source: string): string {
  const text = source.trim();
  if (text.length <= ASSISTANT_CITATION_MAX_TEXT_LENGTH) return text;
  return text.slice(0, text.lastIndexOf("\n", ASSISTANT_CITATION_MAX_TEXT_LENGTH)).trim();
}

/** The number the page counts for it, for a picture, where nothing counts. */
function figureNumber(root: HTMLElement | null): number {
  const markdown = root?.closest(".chat-markdown");
  const view = root?.ownerDocument.defaultView;
  if (!root || !markdown || !view) return 1;
  const before = Number(view.getComputedStyle(markdown).getPropertyValue("--figures-before"));
  const blocks = [...markdown.querySelectorAll(".chat-markdown-figure")];
  return (before || 0) + blocks.findIndex((block) => block.contains(root)) + 1;
}

interface Frame {
  readonly width: number;
  readonly sansFont: string;
}

function FigureSheet({
  figure,
  view,
  setView,
  hidden,
  setHidden,
  number,
  numberOf,
  onOpenLarge,
  isLarge = false,
}: {
  figure: Figure;
  view: View;
  setView: (view: View) => void;
  hidden: ReadonlySet<string>;
  setHidden: (names: ReadonlyArray<string>) => void;
  /** Null where the page counts. */
  number: number | null;
  numberOf: () => number;
  onOpenLarge?: () => void;
  isLarge?: boolean;
}) {
  const gt = useGT();
  const [frame, setFrame] = useState<Frame | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const searching = use(MarkdownFindContext);
  const showTable = findRevealRef(() => setView("table"));
  const isWork = figure.kind === "work";
  const shown = isWork ? "figure" : view;
  const measureFrame = (node: HTMLDivElement | null) => {
    if (!node) return;
    const read = () => {
      const width = Math.floor(node.clientWidth);
      const sansFont = node.ownerDocument.defaultView?.getComputedStyle(node).fontFamily ?? "";
      setFrame((last) =>
        last?.width === width && last.sansFont === sansFont ? last : { width, sansFont },
      );
    };
    read();
    return observeResize(node, read);
  };
  const drawing =
    frame === null || frame.width === 0
      ? null
      : drawFigure(figure, {
          width: frame.width,
          sansFont: frame.sansFont,
          measure: measureFigureText(frame.sansFont),
          hidden,
          at,
          focus: focus !== null && hidden.has(focus) ? null : focus,
          ...(isLarge ? { maxHeight: 420 } : {}),
        });
  const toggle = (name: string) =>
    setHidden(hidden.has(name) ? [...hidden].filter((one) => one !== name) : [...hidden, name]);

  const actions = (
    <FigureActions
      figure={figure}
      view={shown}
      hidden={hidden}
      width={frame?.width ?? 0}
      numberOf={numberOf}
      onOpenLarge={onOpenLarge}
    />
  );
  return (
    <div
      dir="ltr"
      data-figure-sheet=""
      className={cn(
        "group/figure relative text-start",
        isWork ? "px-3 pb-2" : "px-2.5 pt-1.5 pb-2",
      )}
    >
      {isWork ? (
        <div
          data-figure-actions=""
          className="absolute end-2 -top-3.5 z-1 opacity-0 group-hover/figure:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
        >
          {actions}
        </div>
      ) : (
        <div
          className="mb-1.5 flex items-center justify-between select-none"
          data-thread-find-ignore
        >
          <div className="flex" role="group" aria-label={gt`Show as`}>
            <ViewButton isOn={shown === "figure"} onClick={() => setView("figure")}>
              <T>Figure</T>
            </ViewButton>
            <ViewButton isOn={shown === "table"} onClick={() => setView("table")}>
              <T>Table</T>
            </ViewButton>
            <ViewButton isOn={shown === "latex"} onClick={() => setView("latex")}>
              LaTeX
            </ViewButton>
          </div>
          {actions}
        </div>
      )}
      <div ref={measureFrame} className="w-full">
        {shown === "table" ? (
          <div data-figure-letters="" className="overflow-x-auto">
            <FigureTable figure={figure} />
          </div>
        ) : shown === "latex" && !isWork ? (
          <pre className="overflow-auto text-xs select-text">
            <code>{figureLatex(figure)}</code>
          </pre>
        ) : (
          <>
            {drawing ? (
              <div
                className="relative select-none"
                style={{ height: drawing.height }}
                data-thread-find-ignore
              >
                {toReact(drawing.svg, "svg", { "aria-hidden": true, className: "block" })}
                {drawing.plot && !isWork ? (
                  <PlotArea
                    figure={figure}
                    plot={drawing.plot}
                    at={at}
                    setAt={setAt}
                    hidden={hidden}
                  />
                ) : null}
                {drawing.names.map(({ name, left, top, width, height }) => (
                  <button
                    key={name}
                    type="button"
                    aria-label={hidden.has(name) ? gt`Show ${{ name }}` : gt`Hide ${{ name }}`}
                    className="absolute cursor-pointer -outline-offset-2 focus-visible:outline-2"
                    style={{ left, top, width, height }}
                    onClick={() => toggle(name)}
                    onPointerEnter={() => setFocus(name)}
                    onPointerLeave={() => setFocus(null)}
                  />
                ))}
              </div>
            ) : null}
            <div className="sr-only" data-thread-find-ignore>
              <FigureTable figure={figure} />
            </div>
            {searching ? (
              <div ref={showTable} hidden aria-hidden>
                <FigureTable figure={figure} />
              </div>
            ) : null}
          </>
        )}
      </div>
      <div data-figure-letters="" className="mt-1.5 px-0.5">
        <strong>
          <T>Fig.</T>{" "}
          {number === null ? <span className="before:content-[counter(figure)]" /> : number}.
        </strong>{" "}
        {[figure.caption, ...(drawing?.notes ?? [])].join(" ")}
      </div>
    </div>
  );
}

const camelCase = (name: string) =>
  name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

function toReact(
  { tag, attributes, children }: FigureElement,
  key: string | number,
  more: ComponentProps<"svg"> = {},
): ReactNode {
  const props = Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [camelCase(name), value]),
  );
  return createElement(
    tag,
    { ...props, ...more, key },
    ...children.map((child, index) => (typeof child === "string" ? child : toReact(child, index))),
  );
}

/** Follows the mouse, a finger or the arrow keys, and tells the values where it stands. */
function PlotArea({
  figure,
  plot,
  at,
  setAt,
  hidden,
}: {
  figure: PlotFigure;
  plot: NonNullable<ReturnType<typeof drawFigure>["plot"]>;
  at: number | null;
  setAt: (at: number | null) => void;
  hidden: ReadonlySet<string>;
}) {
  const last = plot.at.length - 1;
  const follow = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The page can be zoomed: the box on the screen is then not the size it was drawn for.
    const x = plot.left + ((event.clientX - box.left) / box.width) * plot.width;
    let nearest = 0;
    for (const [index, place] of plot.at.entries())
      if (Math.abs(place - x) < Math.abs(plot.at[nearest]! - x)) nearest = index;
    setAt(nearest);
  };
  const move = (event: KeyboardEvent) => {
    const next = {
      ArrowLeft: at === null ? last : Math.max(0, at - 1),
      ArrowRight: at === null ? 0 : Math.min(last, at + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) setAt(next);
    else if (event.key === "Escape" && at !== null) setAt(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={figure.caption}
      aria-valuemin={1}
      aria-valuemax={last + 1}
      aria-valuenow={(at ?? 0) + 1}
      aria-valuetext={figureReading(figure, at ?? 0, hidden)}
      className="absolute -outline-offset-2 focus-visible:outline-2"
      style={{ left: plot.left, top: plot.top, width: plot.width, height: plot.height }}
      onPointerDown={follow}
      onPointerMove={follow}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={move}
    />
  );
}

function FigureTable({ figure }: { figure: Figure }) {
  const [head = [], ...rows] = figureTable(figure);
  /* oxlint-disable react/no-array-index-key -- a changed source is read again as a whole */
  return (
    <table>
      <thead>
        <tr>
          {head.map((name, index) => (
            <th key={index} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((cells, row) => (
          <tr key={row}>
            {cells.map((cell, index) => (
              <td key={index}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
  /* oxlint-enable react/no-array-index-key */
}

function ViewButton({ isOn, ...props }: ComponentProps<"button"> & { isOn: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      className={cn(
        "cursor-pointer border-b-2 px-1.5 text-xs leading-5 -outline-offset-2 focus-visible:outline-2",
        isOn ? "border-current font-semibold" : "border-transparent",
      )}
      {...props}
    />
  );
}

function ActionButton({
  label,
  children,
  onClick,
}: {
  label: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className="inline-flex size-6 cursor-pointer items-center justify-center -outline-offset-2 focus-visible:outline-2 [&_svg]:size-3.5"
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}

function FigureActions({
  figure,
  view,
  hidden,
  width,
  numberOf,
  onOpenLarge,
}: {
  figure: Figure;
  view: View;
  hidden: ReadonlySet<string>;
  width: number;
  numberOf: () => number;
  onOpenLarge: (() => void) | undefined;
}) {
  const gt = useGT();
  const timeline = use(TimelineRowCtx);
  const cite = use(CardCiteContext) ?? timeline?.onCiteAssistantText;
  const { copyToClipboard, copyPngToClipboard, isCopied } = useCopyToClipboard<View>({
    timeout: 1200,
    onError: (cause) =>
      reportMarkdownActionFailure({ operation: "copy-code-block", language: "figure" }, cause),
  });
  const copyLabel = isCopied
    ? gt`Copied`
    : view === "table"
      ? gt`Copy table`
      : view === "latex"
        ? gt`Copy LaTeX`
        : gt`Copy picture`;

  const copyTable = (sheet: Element) => {
    const table = sheet.querySelector("table");
    if (!table) return;
    copyToClipboard(serializeTableElementToMarkdown(table), "table", {
      "text/html": `<meta charset="utf-8">${serializeTableElementToHtml(table)}`,
    });
  };
  const copy = (event: MouseEvent<HTMLButtonElement>) => {
    const sheet = event.currentTarget.closest("[data-figure-sheet]");
    if (!sheet) return;
    // Plain http from another computer has no clipboard for pictures; the numbers always copy.
    const canCopyPicture =
      typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
    if (view === "latex" && figure.kind !== "work") copyToClipboard(figureLatex(figure), "latex");
    else if (view === "table" || !canCopyPicture) copyTable(sheet);
    else
      copyPngToClipboard(() => figurePng(figure, { width, number: numberOf(), hidden }), "figure");
  };
  const citeFigure = (event: MouseEvent<HTMLButtonElement>) => {
    const root = event.currentTarget.closest<HTMLElement>("[data-markdown-figure]");
    const captured = root && captureFigureCitation(root);
    if (!captured || !cite) return;
    const { source, range, viewport, selector } = captured;
    const box = source.getBoundingClientRect();
    const names = [...hidden].join(", ");
    cite(
      {
        version: 1,
        environmentId: EnvironmentId.make(source.dataset.assistantCitationEnvironment ?? ""),
        threadId: ThreadId.make(source.dataset.assistantCitationThread ?? ""),
        messageId: MessageId.make(source.dataset.assistantCitationSource ?? ""),
        ...selector,
        ...(names === "" ? {} : { comment: gt`Hidden in the figure: ${{ names }}` }),
      },
      {
        source,
        range,
        viewport,
        ...(event.detail === 0
          ? {}
          : { clickedAt: { x: event.clientX - box.left, y: event.clientY - box.top } }),
      },
    );
  };
  return (
    <div className="flex" role="toolbar" aria-label={gt`Figure actions`}>
      {cite && onOpenLarge ? (
        <ActionButton
          label={gt({ context: "verb, button that quotes the selected text" })`Cite`}
          onClick={citeFigure}
        >
          <QuoteIcon />
        </ActionButton>
      ) : null}
      <ActionButton label={copyLabel} onClick={copy}>
        {isCopied ? <CheckIcon /> : <CopyIcon />}
      </ActionButton>
      {onOpenLarge ? (
        <ActionButton label={gt`Open large`} onClick={onOpenLarge}>
          <Maximize2Icon />
        </ActionButton>
      ) : null}
    </div>
  );
}
