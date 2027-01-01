import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { mayContainMath, parseMarkdownWithMath } from "./markdownMath.ts";

/** A block of a Markdown file that holds text itself, with the lines it comes from. */
export interface MarkdownTextBlock {
  readonly text: string;
  /** The first and last line of the block, counted from 1. */
  readonly startLine: number;
  readonly endLine: number;
  /** The line of a code block's or formula's first own line, after an opening fence. */
  readonly textLine: number;
  readonly isCode: boolean;
  /** Other blocks can stand in the same line. */
  readonly isCell: boolean;
  readonly isNote: boolean;
}

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

function phrasingText(node: Nodes): string {
  if (node.type === "text" || node.type === "inlineCode" || node.type === "inlineMath")
    return node.value;
  return "children" in node ? node.children.map(phrasingText).join("") : "";
}

/** The text blocks of a file, in the order they stand in it, and the HTML between them. */
export function markdownTextBlocks(
  markdown: string,
  math: boolean,
): { readonly blocks: MarkdownTextBlock[]; readonly html: string[] } {
  const blocks: MarkdownTextBlock[] = [];
  const html: string[] = [];
  const visit = (node: Nodes, isNote: boolean) => {
    const isCode = node.type === "code" || node.type === "math";
    if (
      isCode ||
      node.type === "paragraph" ||
      node.type === "heading" ||
      node.type === "tableCell"
    ) {
      const { start, end } = node.position!;
      const text = isCode ? node.value : phrasingText(node);
      const isFenced =
        node.type === "math" ||
        (node.type === "code" && /^(?:`{3}|~{3})/.test(markdown.slice(start.offset, end.offset)));
      blocks.push({
        text,
        startLine: start.line,
        endLine: end.line,
        textLine: start.line + (isFenced ? 1 : 0),
        isCode,
        isCell: node.type === "tableCell",
        isNote,
      });
    } else if (node.type === "html") {
      html.push(node.value);
    } else if ("children" in node) {
      const inNote = isNote || node.type === "footnoteDefinition";
      for (const child of node.children) visit(child, inNote);
    }
  };
  visit(
    math && mayContainMath(markdown) ? parseMarkdownWithMath(markdown) : parser.parse(markdown),
    false,
  );
  return { blocks, html };
}
