import { expect, it } from "vite-plus/test";

import { type PlotFigure, readFigure } from "./figure.ts";
import { drawFigure, type FigureElement, figureLatex, figureSvg } from "./figureDrawing.ts";

const plot = (table: string, more = "") => {
  const figure = readFigure(`Sizes.\n\n${table}\n\nAxis: Size (MB)\n${more}`);
  if (figure.kind !== "lines" && figure.kind !== "bars") throw new Error(JSON.stringify(figure));
  return figure;
};
const elements = (node: FigureElement | string): FigureElement[] =>
  typeof node === "string" ? [] : [node, ...node.children.flatMap(elements)];
const draw = (figure: PlotFigure, options: Partial<Parameters<typeof drawFigure>[1]> = {}) =>
  drawFigure(figure, { width: 500, ...options });

it("breaks a line where a value is missing", () => {
  const { svg } = draw(plot("x  A\n1  1\n2  2\n3  -\n4  2\n5  1"));
  const lines = elements(svg).flatMap(({ attributes }) =>
    /L/.test(String(attributes.d)) ? [String(attributes.d)] : [],
  );
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^M[^ML]+L[^ML]+M[^ML]+L[^ML]+$/);
});

it("shows a lone value among many missing ones", () => {
  const rows = Array.from({ length: 200 }, (_, index) => `${index}  ${index === 5 ? 3 : "-"}`);
  const { svg } = draw(plot(`x  A\n${rows.join("\n")}`), { width: 400 });
  expect(elements(svg).some(({ attributes }) => /^M[\d. ]+h2$/.test(String(attributes.d)))).toBe(
    true,
  );
});

it("leaves room in LaTeX for a range below zero", () => {
  for (const cell of ["0.2 (-0.3 to 0.7)", "-1 (1-2)"])
    expect(figureLatex(plot(`x  A\n1  ${cell}`, "Kind: bars"))).not.toContain("ymin=0");
  expect(figureLatex(plot("x  A\n1  0.2 (0.1 to 0.7)", "Kind: bars"))).toContain("ymin=0");
});

it.each([300, 500])("moves nothing while a position is read, %ipx wide", (width) => {
  const figure = plot(
    "x  A  Second\n1  1 (0.5-2)  300,000\n2  -  4",
    "Runs: 3\nA: a meaning that is long enough for the line below its name",
  );
  const still = draw(figure, { width });
  const read = draw(figure, { width, at: 1 });
  expect(read.height).toBe(still.height);
  expect(read.plot).toEqual(still.plot);
  expect(read.names.map(({ top, left }) => [top, left])).toEqual(
    still.names.map(({ top, left }) => [top, left]),
  );
});

it.each([
  ["one point", "x  A\n1  5"],
  ["equal values", "x  A  B\n1  5  5\n2  5  5"],
  ["only zeros", "x  A\n1  0\n2  0"],
  ["far apart", "x  A\n1  1e-90\n2  1e90"],
  ["below zero", "x  A\n1  -5 (-9 to -2)\n2  -"],
])("draws %s with real numbers inside the sheet", (_, table) => {
  for (const kind of ["lines", "bars"]) {
    const { svg, width, height } = draw(plot(table, `Kind: ${kind}`));
    expect(figureSvg(svg)).not.toMatch(/NaN|Infinity|undefined/);
    for (const { tag, attributes } of elements(svg)) {
      if (tag !== "circle" && tag !== "rect") continue;
      const [x, y] = [Number(attributes.cx ?? attributes.x), Number(attributes.cy ?? attributes.y)];
      expect(x >= 0 && x <= width && y >= 0 && y <= height).toBe(true);
    }
  }
});

it("draws a stranger's names as letters, not as elements", () => {
  const figure = plot('x  <script>alert(1)</script>  "&\n1  1  2');
  const svg = figureSvg(draw(figure, { number: 1 }).svg);
  expect(svg).not.toContain("<script");
  expect(svg).toContain("&lt;script&gt;");
});
