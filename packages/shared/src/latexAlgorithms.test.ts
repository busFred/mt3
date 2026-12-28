import { describe, expect, it } from "vite-plus/test";

import { fenceLatexAlgorithms, pseudocodeSource } from "./latexAlgorithms.ts";

const ALGORITHM = "\\begin{algorithm}[H]\n\\caption{a\\_b}\n\n\\State x\n\\end{algorithm}\n";

const sourceIn = (text: string, language = "algorithm") => {
  const fenced = fenceLatexAlgorithms(text);
  const start = fenced.search(/~{7}/);
  const codeStart = fenced.indexOf("\n", start) + 1;
  const code = fenced.slice(codeStart, fenced.indexOf("~~~~~~~", codeStart));
  return pseudocodeSource({ language, code, text: fenced, start, isClosed: true })?.latex;
};

describe("fenceLatexAlgorithms", () => {
  it("fences an algorithm without moving any offset, and gives its LaTeX back", () => {
    const text = `Before\n${ALGORITHM}after`;
    const fenced = fenceLatexAlgorithms(text);
    expect(fenced).toHaveLength(text.length);
    expect(fenced.split("\n")[1]).toBe("~~~~~~~algorithm [H]");
    expect(fenced.split("\n").at(-1)).toBe("after");
    expect(sourceIn(text)).toBe(ALGORITHM);
    const starred = "\\begin{algorithm*}\\caption{\\_}\nx\\;\n\\end{algorithm*} % done\n";
    expect(sourceIn(starred, "algorithm*")).toBe(starred.replace(" % done", ""));
  });

  it("leaves everything else as it is", () => {
    for (const text of [
      "```latex\n" + ALGORITHM + "```",
      "> ~~~\n> x\n" + ALGORITHM,
      "- ```\n" + ALGORITHM,
      "Use `\\begin{algorithm}` and `\\end{algorithm}`.",
      "\\begin{algorithm} is how it starts\n\\end{algorithm}",
      "<div>\n" + ALGORITHM + "</div>",
      "1. a\n   \\begin{algorithm}\n\\State x\n   \\end{algorithm}",
      "\\begin{algorithm}\nnever closed",
      "\\begin{algorithm}\n\\end{algorithmic}",
    ]) {
      expect(fenceLatexAlgorithms(text)).toBe(text);
    }
  });

  it("gets through a long line of spaces", () => {
    const text = `${" ".repeat(200_000)}x\n${ALGORITHM}`;
    // A minute with a search that goes back for each space, far over the time a test has.
    expect(fenceLatexAlgorithms(text)).toContain("~~~~~~~algorithm");
  });

  it("fences one that is still being written", () => {
    const text = "\\begin{algorithm}\n\n\\State x";
    expect(fenceLatexAlgorithms(text, true)).toBe("~~~~~~~algorithm \n\n\\State x");
  });

  it("leaves pseudocode in plain words an ordinary code block", () => {
    const block = { language: "pseudocode", text: "", start: undefined, isClosed: true };
    expect(pseudocodeSource({ ...block, code: "for each x\n  visit(x)\n" })).toBeNull();
    expect(pseudocodeSource({ ...block, code: "\\State x\n" })).toMatchObject({ isFenced: true });
  });
});
