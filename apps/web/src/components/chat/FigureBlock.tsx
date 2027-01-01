import { ASSISTANT_CITATION_MAX_TEXT_LENGTH } from "@t3tools/contracts/assistantCitations";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type Figure,
  FIGURE_COLORS,
  type FigureColors,
  figureProblemsNote,
  type PlotFigure,
  readFigure,
} from "@t3tools/shared/figure";
import {
  drawFigure,
  drawReading,
  FIGURE_FONT,
  type FigureArea,
  figureColorsOf,
  type FigureElement,
  figureLatex,
  figureReading,
  figureTables,
} from "@t3tools/shared/figureDrawing";
import {
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "@t3tools/shared/markdownClipboard";
import { T, useGT, Var } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardCopyIcon,
  CopyIcon,
  Maximize2Icon,
  QuoteIcon,
} from "lucide-react";
import {
  type ComponentProps,
  createElement,
  Fragment,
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
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { FigureNote } from "./FigureNotes";
import { CardCiteContext, CopyFigureCitationContext } from "./figureContexts";
import { type FigurePlace, useFigureFiles } from "./figureFiles";
import { figurePng, measureFigureText } from "./figurePicture";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import { TimelineRowCtx } from "./timelineRowContext";
import { useTimelineRowState } from "./timelineRowState";

type View = "figure" | "table" | "latex";
const NO_NAMES: ReadonlyArray<string> = [];
const isFollowed = (figure: Figure): figure is PlotFigure =>
  figure.kind === "lines" || figure.kind === "bars";

/** A figure as the agent wrote it, drawn anew for each width. */
export default function FigureBlock({
  source,
  copyMarkdown,
  environmentId,
  folder,
  waiting,
  children,
}: FigurePlace & {
  source: string;
  copyMarkdown: string;
  /** Shown while a file is read. */
  waiting: ReactNode;
  /** The code, shown when it is refused. */
  children: ReactNode;
}) {
  const written = readFigure(source);
  const fileOf = useFigureFiles(
    { environmentId, folder },
    written.kind === "waiting" ? written.files : NO_NAMES,
  );
  const figure = written.kind === "waiting" ? readFigure(source, fileOf) : written;
  const noteRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useTimelineRowState<View>(`figure-view:${source}`, "figure");
  const [hidden, setHidden] = useTimelineRowState(`figure-hidden:${source}`, NO_NAMES);
  const [colors, setColors] = useTimelineRowState<FigureColors | null>(
    `figure-colors:${source}`,
    null,
  );
  const [large, setLarge] = useState<number | null>(null);
  if (figure.kind === "waiting") return waiting;
  if (figure.kind === "refused") {
    return (
      <div ref={noteRef}>
        {children}
        <FigureNote
          {...(written.kind === "refused"
            ? {}
            : {
                problemOf: () =>
                  figureProblemsNote([
                    {
                      figure: figureNumber(noteRef.current),
                      kind: "refused",
                      reason: figure.reason,
                    },
                  ]),
              })}
        >
          <T>
            Not drawn: <Var>{figure.reason}</Var>
          </T>
        </FigureNote>
      </div>
    );
  }
  const shared = { figure, view, setView, hidden: new Set(hidden), setHidden, colors, setColors };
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
  colors,
  setColors,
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
  /** What the reader chose for the maps; null leaves them as the figure starts. */
  colors: FigureColors | null;
  setColors: (colors: FigureColors) => void;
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
          colors,
          ...(isLarge ? { maxHeight: 420 } : {}),
        });
  const toggle = (name: string) =>
    setHidden(hidden.has(name) ? [...hidden].filter((one) => one !== name) : [...hidden, name]);

  const actions = (
    <FigureActions
      figure={figure}
      colors={colors}
      setColors={setColors}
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
            <FigureTables figure={figure} />
          </div>
        ) : shown === "latex" && !isWork ? (
          <pre className="overflow-auto text-xs select-text">
            <code>{figureLatex(figure, colors)}</code>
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
                {drawing.areas.length > 0 ? (
                  <ReadingAreas drawing={drawing} sansFont={frame?.sansFont ?? ""} />
                ) : null}
                {drawing.plot && isFollowed(figure) ? (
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
              <FigureTables figure={figure} />
            </div>
            {searching ? (
              <div ref={showTable} hidden aria-hidden>
                <FigureTables figure={figure} />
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

/** A box with the values beside the mouse, a finger or the place the arrow keys reached. */
function ReadingAreas({
  drawing,
  sansFont,
}: {
  drawing: ReturnType<typeof drawFigure>;
  sansFont: string;
}) {
  const [at, setAt] = useState<{ area: number; index: number } | null>(null);
  const area = at === null ? undefined : drawing.areas[at.area];
  const reading = area && at && at.index < area.count ? area.reading(at.index) : null;
  return (
    <>
      {drawing.areas.map((one, index) => (
        <ReadingArea
          key={one.name}
          area={one}
          at={at?.area === index && at.index < one.count ? at.index : null}
          setAt={(next) => setAt(next === null ? null : { area: index, index: next })}
        />
      ))}
      {reading ? (
        <svg
          aria-hidden
          data-figure-reading=""
          className="pointer-events-none absolute inset-0 overflow-visible"
          width={drawing.width}
          height={drawing.height}
          fontFamily={FIGURE_FONT}
          fontSize={13}
        >
          {toReact(drawReading(reading, drawing, measureFigureText(sansFont)), "reading")}
        </svg>
      ) : null}
    </>
  );
}

function ReadingArea({
  area,
  at,
  setAt,
}: {
  area: FigureArea;
  at: number | null;
  setAt: (at: number | null) => void;
}) {
  const gt = useGT();
  const { stride } = area;
  const last = area.count - 1;
  const follow = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The page can be zoomed: the box on the screen is then not the size it was drawn for.
    setAt(
      area.nearest(
        area.left + ((event.clientX - box.left) / box.width) * area.width,
        area.top + ((event.clientY - box.top) / box.height) * area.height,
      ),
    );
  };
  const move = (event: KeyboardEvent) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ...(stride > 0 ? { ArrowUp: -stride, ArrowDown: stride } : {}),
    };
    const step = steps[event.key];
    if (step !== undefined) {
      const next = (at ?? 0) + (at === null ? 0 : step);
      if (next >= 0 && next <= last) setAt(next);
    } else if (event.key === "Home") setAt(0);
    else if (event.key === "End") setAt(last);
    else if (event.key === "Escape" && at !== null) setAt(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const { title, lines } = area.reading(at ?? 0);
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={area.name || gt`Values`}
      aria-valuemin={1}
      aria-valuemax={area.count}
      aria-valuenow={(at ?? 0) + 1}
      aria-valuetext={[title, ...lines].filter((line) => line !== "").join(", ")}
      className="absolute -outline-offset-2 focus-visible:outline-2"
      style={{ left: area.left, top: area.top, width: area.width, height: area.height }}
      onPointerDown={follow}
      onPointerMove={follow}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={move}
    />
  );
}

function FigureTables({ figure }: { figure: Figure }) {
  const tables = figureTables(figure);
  return tables.map(({ title, rows }) => (
    <Fragment key={title}>
      {title === "" ? null : <div className="mt-2 mb-1">{title}</div>}
      <FigureTable rows={rows} />
    </Fragment>
  ));
}

function FigureTable({ rows: all }: { rows: ReadonlyArray<ReadonlyArray<string>> }) {
  const [head = [], ...rows] = all;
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

function ColorsMenu({
  colors,
  setColors,
}: {
  colors: FigureColors;
  setColors: (colors: FigureColors) => void;
}) {
  const gt = useGT();
  const names: Record<FigureColors, string> = {
    blue: gt({ context: "colors of a map" })`Blue`,
    viridis: "Viridis",
    gray: gt({ context: "colors of a map" })`Gray`,
    "blue to red": gt({ context: "colors of a map" })`Blue to red`,
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={gt`Colors: ${{ name: names[colors] }}`}
            className="inline-flex h-6 cursor-pointer items-center gap-1 px-1.5 text-xs -outline-offset-2 focus-visible:outline-2 [&_svg]:size-3"
          />
        }
      >
        {names[colors]}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end" width="content">
        <MenuRadioGroup value={colors} onValueChange={(value: FigureColors) => setColors(value)}>
          {FIGURE_COLORS.map((value) => (
            <MenuRadioItem key={value} value={value} closeOnClick>
              {names[value]}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function FigureActions({
  figure,
  colors,
  setColors,
  view,
  hidden,
  width,
  numberOf,
  onOpenLarge,
}: {
  figure: Figure;
  colors: FigureColors | null;
  setColors: (colors: FigureColors) => void;
  view: View;
  hidden: ReadonlySet<string>;
  width: number;
  numberOf: () => number;
  onOpenLarge: (() => void) | undefined;
}) {
  const gt = useGT();
  const startColors = figureColorsOf(figure);
  const timeline = use(TimelineRowCtx);
  const cite = use(CardCiteContext) ?? timeline?.onCiteAssistantText;
  const copyCitation = use(CopyFigureCitationContext);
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
    const shown = [...sheet.querySelectorAll("table")];
    const tables = shown.filter((table) => !table.closest("[hidden]"));
    const titles = figureTables(figure).map(({ title }) => title);
    const all = tables.map((table, index) => ({
      table,
      title: tables.length > 1 ? (titles[index] ?? "") : "",
    }));
    if (all.length === 0) return;
    copyToClipboard(
      all
        .map(({ table, title }) =>
          [...(title === "" ? [] : [title]), serializeTableElementToMarkdown(table)].join("\n\n"),
        )
        .join("\n\n"),
      "table",
      {
        "text/html": `<meta charset="utf-8">${all.map(({ table }) => serializeTableElementToHtml(table)).join("<br>")}`,
      },
    );
  };
  const copy = (event: MouseEvent<HTMLButtonElement>) => {
    const sheet = event.currentTarget.closest("[data-figure-sheet]");
    if (!sheet) return;
    // Plain http from another computer has no clipboard for pictures; the numbers always copy.
    const canCopyPicture =
      typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";
    if (view === "latex" && figure.kind !== "work")
      copyToClipboard(figureLatex(figure, colors), "latex");
    else if (view === "table" || !canCopyPicture) copyTable(sheet);
    else
      copyPngToClipboard(
        () => figurePng(figure, { width, number: numberOf(), hidden, colors }),
        "figure",
      );
  };
  const citeFigure = (event: MouseEvent<HTMLButtonElement>, copies = false) => {
    const root = event.currentTarget.closest<HTMLElement>("[data-markdown-figure]");
    const captured = root && captureFigureCitation(root);
    if (!captured || !cite) return;
    const { source, range, viewport, selector } = captured;
    const box = source.getBoundingClientRect();
    const names = [...hidden].join(", ");
    const citation = {
      version: 1 as const,
      environmentId: EnvironmentId.make(source.dataset.assistantCitationEnvironment ?? ""),
      threadId: ThreadId.make(source.dataset.assistantCitationThread ?? ""),
      messageId: MessageId.make(source.dataset.assistantCitationSource ?? ""),
      ...selector,
      ...(names === "" ? {} : { comment: gt`Hidden in the figure: ${{ names }}` }),
    };
    if (copies) {
      copyCitation(citation, { notifySuccess: true });
      return;
    }
    cite(citation, {
      source,
      range,
      viewport,
      ...(event.detail === 0
        ? {}
        : { clickedAt: { x: event.clientX - box.left, y: event.clientY - box.top } }),
    });
  };
  return (
    <div className="flex" role="toolbar" aria-label={gt`Figure actions`}>
      {startColors !== null && view !== "table" ? (
        <ColorsMenu colors={colors ?? startColors} setColors={setColors} />
      ) : null}
      {cite && onOpenLarge ? (
        <>
          <ActionButton
            label={gt({ context: "verb, button that quotes the selected text" })`Cite`}
            onClick={citeFigure}
          >
            <QuoteIcon />
          </ActionButton>
          <ActionButton label={gt`Copy as citation`} onClick={(event) => citeFigure(event, true)}>
            <ClipboardCopyIcon />
          </ActionButton>
        </>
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
