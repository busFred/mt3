import { describe, expect, it } from "vite-plus/test";

import { type Figure, type FigureFile, readFigure } from "./figure.ts";
import { drawFigure, figureLatex, figureSvg, figureTables } from "./figureDrawing.ts";

const GRID = "0,0.5,1\n0.25,nan,0.75";
const files =
  (named: Readonly<Record<string, FigureFile>>) =>
  (path: string): FigureFile | undefined =>
    named[path];
const map = (more = "", file = "/w/a.csv") =>
  `Level. Darker is higher.\n\nKind: map\nAxis: Level (share)\nFile: ${file}\n${more}`;
const readMap = (text: string, more = "") => readFigure(map(more), files({ "/w/a.csv": { text } }));
const reasonOf = (figure: ReturnType<typeof readFigure>) =>
  figure.kind === "refused" ? figure.reason : figure.kind;
const drawn = (figure: ReturnType<typeof readFigure>): Figure => {
  if (figure.kind === "refused" || figure.kind === "waiting") throw new Error(reasonOf(figure));
  return figure;
};

describe("the grid of a map", () => {
  it("waits for its file, then reads it with the first line at the top", () => {
    expect(readFigure(map())).toEqual({ kind: "waiting", files: ["/w/a.csv"] });
    const figure = readMap(GRID, "Rows: Pixel row, 2 to 0");
    expect(figure).toMatchObject({
      kind: "map",
      rows: { label: "Pixel row", count: 2, from: 2, to: 0 },
      columns: { count: 3, from: 0, to: 3 },
    });
    expect(figure.kind === "map" && [...figure.values]).toEqual([0, 0.5, 1, 0.25, NaN, 0.75]);
  });

  it("is a map also when only its own settings say so", () => {
    const figure = readFigure(
      "Level.\n\nFile: /w/a.csv\nAxis: Level (share)\nMark Test: 1 1",
      files({ "/w/a.csv": { text: GRID } }),
    );
    expect(figure.kind).toBe("map");
  });

  it.each([
    ["with names", "true,Cat,Dog\nCat,1,2\nDog,3,4"],
    ["counted by a table library", ",0,1\n0,1,2\n1,3,4"],
    ["split by spaces", "1 2\n3 4"],
    ["split by tabs, with a remark", "# made by a script\n1\t2\n3\t4\n"],
  ])("reads a file %s", (_, text) => {
    const figure = readMap(text);
    expect(figure.kind === "map" && [...figure.values]).toEqual([1, 2, 3, 4]);
  });

  it.each([
    ["1,2\n3", 'Line 2 of "a.csv" has 1 columns, the first one has 2'],
    ["1,2\n3,x4", 'holds "x4", which is not a plain number'],
    ["", "are missing"],
    [Array(600).fill("1,2").join("\n"), "has 600 lines and 2 columns; a map shows at most 512"],
    ["1,".repeat(600_000), "larger than 1 MB"],
    ["Cat,1,2\nDog,3,4", "can be names or numbers"],
  ])("refuses a file with a plain sentence (%#)", (text, reason) => {
    expect(reasonOf(readMap(text))).toContain(reason);
  });

  it("says why a file is not there, and reads no other kind of file", () => {
    const problem = 'The file "a.csv" is not there.';
    expect(reasonOf(readFigure(map(), files({ "/w/a.csv": { problem } })))).toBe(problem);
    expect(reasonOf(readFigure(map("", "~/.ssh/id_rsa")))).toContain("is not a .csv");
  });

  it.each([
    ["Contours: 1 2 3 4 5 6 7 8 9", "a map shows at most 8"],
    ["Mark A: 1 1, 4 1", "outside the map"],
    ["Mark A: 1 1 2", "needs pairs"],
    ["Colors: rainbow", "it can be blue, viridis, gray or blue to red"],
    ["Log: y", 'does not use "Log:"'],
  ])("refuses %s", (line, reason) => {
    expect(reasonOf(readMap(GRID, line))).toContain(reason);
  });
});

describe("the other kinds", () => {
  const values = (rows: string, more: string) =>
    readFigure(`Time.\n\n${rows}\n\nAxis: Time (s)\n${more}`);

  it("never takes a column of values for the numbers of the runs", () => {
    for (const kind of ["histogram", "boxes"])
      expect(reasonOf(values("A  B\n4.2  5.1\n3.9  4.8", `Kind: ${kind}`))).toContain(
        "counts the runs",
      );
    const text = "Time\n4.2\n3.9";
    const bare = readFigure(
      "Time.\n\nKind: histogram\nAxis: Time (s)\nFile: a.csv",
      files({ "a.csv": { text } }),
    );
    expect(bare).toMatchObject({ series: [{ name: "Time", values: [{ value: 4.2 }, {}] }] });
  });

  it.each([
    ["x  A\n1  0\n2  5", "Log: y", "above zero"],
    ["x  A\n1  3 (0-4)\n2  5", "Log: y", "above zero"],
    ["x  A\n1  3\n2  5", "Log: y\nGoal: 0", "above zero"],
    ["x  A\nold  3\nnew  5", "Log: x", "is not a number"],
    ["x  A\n1  3\n2  5", "Ranges: band", "needs ranges"],
    ["x  A\nold  3", "Kind: points", "is not a number"],
  ])("refuses what cannot be placed (%#)", (rows, more, reason) => {
    expect(reasonOf(values(rows, more))).toContain(reason);
  });
});

describe("panels", () => {
  const PANELS = `Two views.

Axis: Level (share)

(a) Map
Kind: map
File: /w/a.csv
Mark Test: 1 1

Found with one test.

(b) Error
Tests  Old  New
1      4    3
2      3    1

Axis: Error (%)
New: shares one buffer`;
  const read = files({ "/w/a.csv": { text: GRID } });

  it("reads each with what they share, and keeps their sentences in the caption", () => {
    expect(readFigure(PANELS, read)).toMatchObject({
      kind: "panels",
      caption: "Two views. (a) Found with one test.",
      panels: [
        { letter: "a", title: "Map", figure: { kind: "map", axis: "Level (share)" } },
        { letter: "b", title: "Error", figure: { kind: "lines", axis: "Error (%)" } },
      ],
    });
  });

  it("names the panel that is wrong, and bounds how many there are", () => {
    expect(reasonOf(readFigure(PANELS.replace("Axis: Error (%)", "Axis: Error"), read))).toMatch(
      /^Panel \(b\): Axis has no unit/,
    );
    const many = Array.from(
      { length: 14 },
      (_, index) => `(${String.fromCharCode(97 + index)}) One\nx  A\n1  2\n`,
    );
    expect(reasonOf(readFigure(`Many.\n\nAxis: n (count)\n\n${many.join("\n")}`))).toContain(
      "shows at most 12",
    );
  });

  it("leaves a caption alone that has such lines itself", () => {
    const text = "(a) is before\n(b) is after\n\nx  A\n1  2\n\nAxis: Size (MB)";
    expect(readFigure(text)).toMatchObject({
      kind: "lines",
      caption: "(a) is before (b) is after",
    });
  });

  it.each([260, 420, 740])("draws all of them inside the sheet, %ipx wide", (width) => {
    const drawing = drawFigure(drawn(readFigure(PANELS, read)), { width, number: 1 });
    expect(figureSvg(drawing.svg)).not.toMatch(/NaN|Infinity|undefined/);
    expect(drawing.areas.map((area) => [area.name, area.count])).toEqual([
      ["(a) Map", 6],
      ["(b) Error", 2],
    ]);
    for (const area of drawing.areas) {
      expect(area.left >= 0 && area.left + area.width <= width).toBe(true);
      const place = area.reading(area.count - 1).at;
      expect(area.nearest(...place)).toBe(area.count - 1);
    }
    expect(drawing.areas[0]!.reading(5).lines).toEqual(["Column 3, row 2", "Level 0.75"]);
  });

  it("tells a map in the colors that were chosen, and a large one by its file", () => {
    const figure = drawn(readFigure(PANELS, read));
    expect(figureLatex(figure as never, "gray")).toContain("rgb255=(255,255,255)");
    expect(figureTables(figure)[0]!.rows[2]).toEqual(["1.5", "0.25", "–", "0.75"]);
    const large = Array(50).fill(Array(50).fill("1").join(",")).join("\n");
    const [table] = figureTables(drawn(readMap(large)));
    expect(table!.rows[1]).toEqual(["Level (share)", "50 × 50", "1", "1", "1", "/w/a.csv"]);
  });
});
