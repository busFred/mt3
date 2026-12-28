import { T, Var } from "gt-react";
import katex from "katex";
import { createContext, Fragment, type CSSProperties, type ReactNode, use } from "react";

import "katex/dist/katex.min.css";
import "../../fonts/latin-modern/latin-modern.css";
import "./PseudocodeBlock.css";

import {
  appearanceFontStack,
  PSEUDOCODE_FONT_FAMILY,
  pseudocodeFontScale,
} from "../../appearanceFonts";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  drawPseudocodeFormulas,
  type PseudocodeInline,
  type PseudocodeRow,
  readPseudocode,
} from "@t3tools/shared/pseudocode";

const drawFormula = (tex: string) =>
  katex.renderToString(tex, {
    throwOnError: false,
    errorColor: "var(--destructive)",
    trust: false,
    strict: "ignore",
    maxSize: 20,
    maxExpand: 1000,
  });

const FormulasContext = createContext<ReadonlyMap<string, string>>(new Map());

function read(source: string, math: boolean) {
  try {
    const algorithm = readPseudocode(source, { math });
    return { algorithm, formulas: drawPseudocodeFormulas(algorithm, drawFormula) };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A LaTeX algorithm as algorithm2e's `ruled,linesnumbered,longend` prints one. */
export default function PseudocodeBlock({
  source,
  math,
  copyMarkdown,
  children,
}: {
  source: string;
  math: boolean;
  copyMarkdown: string;
  /** The code, shown when it is not an algorithm. */
  children: ReactNode;
}) {
  const family = useClientSettings((settings) => settings.fontFamilyPseudocode).trim();
  const size = useClientSettings((settings) => settings.fontSizePseudocode);
  const result = read(source, math);
  if (typeof result === "string") {
    return (
      <>
        <div className="px-3 pt-1 text-xs text-destructive">
          <T>
            Unable to draw this algorithm: <Var>{result}</Var>
          </T>
        </div>
        {children}
      </>
    );
  }
  const { algorithm, formulas } = result;
  const digits = String(algorithm.rows.findLast((row) => row.number !== null)?.number ?? "").length;
  return (
    <FormulasContext value={formulas}>
      <div
        className="overflow-x-auto px-3 pt-1 pb-3 leading-normal text-(--code-foreground)"
        data-thread-find-ignore
        data-markdown-pseudocode=""
        data-markdown-copy={copyMarkdown}
        style={
          {
            "--numbers": `${Math.max(2, digits) * 0.36}em`,
            // KaTeX enlarges its letters for the text of other fonts. They are Latin Modern's own.
            "--math-size": family === "" ? "1em" : "1.21em",
            "--mono-font": family === "" ? '"Latin Modern Mono"' : "var(--font-mono)",
            fontFamily: appearanceFontStack(family, `"${PSEUDOCODE_FONT_FAMILY}", serif`),
            fontSize: size === null ? `${pseudocodeFontScale(family)}em` : `${size}px`,
          } as CSSProperties
        }
      >
        <div className="border-t-2 border-b border-current" style={{ paddingBlock: "0.2em" }}>
          <strong>
            <T>Algorithm</T> <span className="before:content-[counter(algorithm)]" />
            {algorithm.caption.length === 0 ? null : ":"}
          </strong>{" "}
          <Inline nodes={algorithm.caption} />
        </div>
        <div className="border-b-2 border-current" style={{ paddingBlock: "0.3em" }}>
          {algorithm.rows.map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a changed source is read again as a whole
            <Row key={index} row={row} verticalLines={algorithm.verticalLines} />
          ))}
        </div>
      </div>
    </FormulasContext>
  );
}

// All in em, so that the layout follows the font size.
const GUTTER = 0.6;
const INDENT = 1.25;
const HANGING = 1.5;
const NUMBER_SIZE = 0.7;
const NUMBER_STYLE: CSSProperties = {
  fontSize: `${NUMBER_SIZE}em`,
  width: `calc(var(--numbers) / ${NUMBER_SIZE})`,
  marginInlineEnd: `${GUTTER / NUMBER_SIZE}em`,
};

function Row({ row, verticalLines }: { row: PseudocodeRow; verticalLines: boolean }) {
  return (
    <div className="relative flex items-baseline">
      <span className="flex-none text-end select-none" style={NUMBER_STYLE}>
        {row.number}
      </span>
      {verticalLines
        ? Array.from({ length: row.level }, (_, level) => (
            <span
              key={level}
              className={cn(
                "absolute inset-y-0 border-s border-current",
                row.feet.includes(level) && "w-[0.6em] border-b",
              )}
              style={{
                insetInlineStart: `calc(var(--numbers) + ${GUTTER + level * INDENT + 0.35}em)`,
              }}
            />
          ))
        : null}
      <span
        className="min-h-lh min-w-0 flex-1"
        style={{
          marginInlineStart: `${(row.level + row.shift) * INDENT}em`,
          paddingInlineStart: `${HANGING}em`,
          textIndent: `-${HANGING}em`,
        }}
      >
        <Inline nodes={row.content} />
      </span>
    </div>
  );
}

function Inline({ nodes }: { nodes: ReadonlyArray<PseudocodeInline> }): ReactNode {
  /* oxlint-disable react/no-array-index-key -- a changed source is read again as a whole */
  return nodes.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "math":
        return <Formula key={index} tex={node.tex} />;
      case "break":
        return <br key={index} />;
      case "bold":
        return (
          <strong key={index}>
            <Inline nodes={node.children} />
          </strong>
        );
      case "italic":
        return (
          <em key={index}>
            <Inline nodes={node.children} />
          </em>
        );
      case "mono":
      case "caps":
        return (
          <span
            key={index}
            style={
              node.kind === "caps"
                ? { fontVariantCaps: "small-caps" }
                : { fontFamily: "var(--mono-font)" }
            }
          >
            <Inline nodes={node.children} />
          </span>
        );
    }
  });
  /* oxlint-enable react/no-array-index-key */
}

function Formula({ tex }: { tex: string }) {
  const markup = use(FormulasContext).get(tex) ?? "";
  return (
    <span
      data-markdown-math="inline"
      data-markdown-copy={`\\(${tex}\\)`}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
