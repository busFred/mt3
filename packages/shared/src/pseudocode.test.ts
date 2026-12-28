import { describe, expect, it } from "vite-plus/test";

import {
  drawPseudocodeFormulas,
  MAX_PSEUDOCODE_BYTES,
  MAX_PSEUDOCODE_DEPTH,
  MAX_PSEUDOCODE_FORMULAS,
  MAX_PSEUDOCODE_LINES,
  type PseudocodeInline,
  readPseudocode,
} from "./pseudocode.ts";

const MARKS = { bold: "*", italic: "/", mono: "`", caps: "^" };

const plain = (nodes: ReadonlyArray<PseudocodeInline>, marks = false): string =>
  nodes
    .map((node) => {
      if (node.kind === "text") return node.text;
      if (node.kind === "math") return `$${node.tex}$`;
      if (node.kind === "break") return "\n";
      const mark = marks ? MARKS[node.kind] : "";
      return mark + plain(node.children, marks) + mark;
    })
    .join("");

const read = (source: string) => readPseudocode(source, { math: true });

/** Each row as its number (`-` without one), two spaces per level, and its text. */
const rows = (source: string) =>
  read(source).rows.map(
    (row) => `${row.number ?? "-"} ${"  ".repeat(row.level)}${plain(row.content)}`,
  );

const marked = (source: string) => read(source).rows.map((row) => plain(row.content, true));

describe("readPseudocode", () => {
  it("reads algpseudocode", () => {
    const source = String.raw`\begin{algorithm}[H]
\caption{Euclid's \emph{gcd}}\label{alg:gcd}
\begin{algorithmic}[1]
\Require $n \ge 0$ % dropped
\Procedure{Euclid}{a,b}
\State r
\While{$r$}\Comment{done if 0}
\If{x}\State 50\% \ElsIf{z \AND y}\State w\Else\State \Return \Call{F}{b}\EndIf
\EndWhile
\ForAll{j}\EndFor
\Repeat\State k\Until{l}
\EndProcedure
\end{algorithmic}
\end{algorithm}`;
    expect(plain(read(source).caption, true)).toBe("Euclid's /gcd/");
    expect(rows(source)).toEqual([
      "- Require: $n \\ge 0$",
      "1 procedure Euclid(a,b)",
      "2   r",
      "3   while $r$ do // done if 0",
      "4     if x then",
      "5       50%",
      "6     else if z and y then",
      "7       w",
      "8     else",
      "9       return F(b)",
      "10     end if",
      "11   end while",
      "12   for all j do",
      "13   end for",
      "14   repeat",
      "15     k",
      "16   until l",
      "17 end procedure",
    ]);
  });

  it("reads algorithm2e with commands the text defines", () => {
    const source = String.raw`\begin{algorithm}
\DontPrintSemicolon\SetAlgoLined\SetNlSty{textbf}{}{:}
\caption{Recursive function}
\SetKwFunction{FRecurs}{FnRecursive}%
\SetKwProg{Fn}{Function}{:}{}
\SetKwInOut{Input}{Input}
\Input{$n$}
\KwResult{r}
\Fn{\FRecurs{$n$}}{
    \uIf{$n = 0$}{
        \KwRet{$1$}\;
    }
    \Else{
        \eIf(\tcp*[h]{why}){a}{b\;}{c\;}
        \tcc{own line}
        \KwRet{$n \cdot$ \FRecurs{$n - 1$}}\;  \tcp*{recursion}
    }
    \ForEach{x}{d\;} \lIf{y}{e} f g\; h
}
\end{algorithm}`;
    expect(rows(source)).toEqual([
      "- Input: $n$",
      "- Result: r",
      "1 Function FnRecursive($n$):",
      "2   if $n = 0$ then",
      "3     return $1$",
      "4   else",
      "5     if a then // why",
      "6       b",
      "7     else",
      "8       c",
      "9     end if",
      "-     /* own line */",
      "10     return $n \\cdot$ FnRecursive($n - 1$) // recursion",
      "11   end if",
      "12   foreach x do",
      "13     d",
      "14   end foreach",
      "15   if y then e",
      "16   f g",
      "17   h",
    ]);
  });

  it("tells the two meanings of a shared name apart by the braces", () => {
    expect(rows("\\If{a}\\State b\\EndIf\n\\If{c}{d\\;}")).toEqual([
      "1 if a then",
      "2   b",
      "3 end if",
      "4 if c then",
      "5   d",
      "6 end if",
    ]);
    expect(rows("\\IF{a} {b}\\ENDIF")).toEqual(["1 if a then b", "2 end if"]);
  });

  it("marks keywords, conditions, names and comments", () => {
    expect(
      marked(
        "\\WHILE{a}\\STATE \\CALL{F}{x} \\textbf{b} {\\small g}~\\& \\COMMENT{c}\\\\ d\\ENDWHILE",
      ),
    ).toEqual(["*while* /a/ *do*", "^F^(x) *b* g\u00a0& `// c`\n d", "*end while*"]);
  });

  it("follows the settings for end lines, vertical lines and numbers", () => {
    const block = "\\While{a}{\\If{b}{c\\;}}";
    expect(rows(`\\SetAlgoShortEnd${block}`).at(-1)).toBe("5 end");
    expect(rows(`\\SetAlgoNoEnd${block}`)).toHaveLength(3);
    const footed = read(`\\SetAlgoVlined${block}`);
    expect(footed.rows.map((row) => row.feet)).toEqual([[], [], [1, 0]]);
    expect(read(`\\SetAlgoNoLine${block}`).verticalLines).toBe(false);
    expect(rows("\\LinesNotNumbered a\\;\\LinesNumbered b\\;")).toEqual(["- a", "1 b"]);
    expect(read("\\Indp a\\;\\Indm b\\;").rows.map((row) => row.shift)).toEqual([1, 0]);
  });

  it("lays out unbalanced blocks and shows unknown commands as written", () => {
    expect(rows("\\IF{a}\n\\STATE b")).toEqual(["1 if a then", "2   b"]);
    expect(rows("\\FOR{i}\\IF{a}\\STATE b\\ENDFOR\\ENDIF\\STATE c")).toEqual([
      "1 for i do",
      "2   if a then",
      "3     b",
      "4 end for",
      "5 end if",
      "6 c",
    ]);
    expect(rows("\\If{a}{b\\; c")).toEqual(["1 if a then", "2   b", "3   c", "4 end if"]);
    expect(rows("\\STATE \\foo{x}{<b>} costs $5")).toEqual(["1 \\foo{x}{<b>} costs $5"]);
  });

  it("finds formulas and leaves the dollars when math is off", () => {
    expect(rows("\\STATE $a\\$b$ \\(z^2\\) \\$5 \\( x \\( y \\) $ c $ d")).toEqual([
      "1 $a\\$b$ $z^2$ $5 $x \\( y$ $c$ d",
    ]);
    const off = readPseudocode("\\STATE $x$", { math: false });
    expect(off.rows[0]!.content).toEqual([{ kind: "text", text: "$x$" }]);
  });

  it("refuses text without an algorithm and text over a limit", () => {
    expect(() => read("  % only a comment\n")).toThrow("no algorithm lines");
    expect(() => read("for each x\n  print \\n")).toThrow("no algorithm lines");
    expect(() => read(`\\State $${"x".repeat(5000)}$`)).toThrow("a formula longer");
    expect(() => read(String.raw`\State $\def\a{xx}\a$`)).toThrow("defines a command");
    expect(plain(read(String.raw`\State $\defeq \left($`).rows[0]!.content)).toContain("defeq");
    expect(() => read("x".repeat(MAX_PSEUDOCODE_BYTES + 1))).toThrow("KiB");
    expect(() => read("\\STATE\n".repeat(MAX_PSEUDOCODE_LINES + 1))).toThrow("lines");
    expect(() => read("\\State " + "$x$".repeat(MAX_PSEUDOCODE_FORMULAS + 1))).toThrow("formulas");
    for (const open of ["\\IF{a}", "\\If{a}{"]) {
      expect(() => read(open.repeat(MAX_PSEUDOCODE_DEPTH + 1))).toThrow("deep");
      expect(() => read(open.repeat(MAX_PSEUDOCODE_DEPTH))).not.toThrow();
    }
    const repeated = `\\SetKw{A}{${"x".repeat(1000)}}${"\\A".repeat(60_000)}`;
    expect(() => read(repeated)).toThrow("typeset");
  });

  it("reads a caption with a short one for lists", () => {
    expect(plain(read(String.raw`\caption[Short]{Detailed}\State x`).caption)).toBe("Detailed");
  });

  it("draws each formula once, and refuses more than a page can show", () => {
    const drawn: Array<string> = [];
    const draw = (elements: number) => (tex: string) => {
      drawn.push(tex);
      return "<b></b>".repeat(elements);
    };
    const algorithm = read(String.raw`\caption{$a$}\If{$b$}\State \textbf{$a$}\EndIf`);
    expect([...drawPseudocodeFormulas(algorithm, draw(1)).keys()]).toEqual(["a", "b"]);
    expect(drawn).toEqual(["a", "b"]);
    expect(() => drawPseudocodeFormulas(algorithm, draw(20_000))).toThrow("formulas");
  });

  it("gets through hostile text", () => {
    const fill = (piece: string) =>
      piece.repeat(Math.floor((MAX_PSEUDOCODE_BYTES - 20) / piece.length));
    for (const piece of ["{", "\\textbf{", "\\( ", "a\\ ", "\\tcp*{a}", "\\If(", "\\"]) {
      expect(() => read(`\\STATE a ${fill(piece)}`)).not.toThrow();
    }
  });
});
