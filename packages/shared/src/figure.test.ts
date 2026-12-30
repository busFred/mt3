import { describe, expect, it } from "vite-plus/test";

import {
  type FigureValue,
  figureProblems,
  figureProblemsNote,
  figureStarts,
  MAX_FIGURE_BYTES,
  readFigure,
} from "./figure.ts";

const LINES = `Time until the session list shows. Lower is better. Average of 3 starts; bars: fastest and slowest.

Sessions in the list  Before         In parts       When seen
100                   1.0 (0.9-1.1)  1.0 (0.9-1.0)  0.9 (0.9-1.0)
3,000                 4.5 (4.2-4.7)  2.8 (2.6-3.1)  -

Kind: lines
Axis: Time (seconds)
Runs: 3
Before: loads the whole list first
In parts: loads 200 sessions
  at a time`;

const reasonOf = (source: string) => {
  const figure = readFigure(source);
  return figure.kind === "refused" ? figure.reason : figure.kind;
};

/** A value as `4.5 [4.2 4.7]`, with ~ before an estimate. */
const written = (value: FigureValue | null) =>
  value === null
    ? "-"
    : `${value.isEstimate ? "~" : ""}${value.value}${value.range ? ` [${value.range.low.value} ${value.range.high.value}]` : ""}`;

const valuesOf = (source: string) => {
  const figure = readFigure(source);
  if (figure.kind !== "lines" && figure.kind !== "bars") throw new Error(reasonOf(source));
  return figure.series.map((series) => series.values.map(written));
};

const withCell = (cell: string) => `Caption.\n\nx | A\n1 | ${cell}\n\nAxis: Size (MB)`;

describe("readFigure", () => {
  it("reads the caption, the table and the names", () => {
    expect(readFigure(LINES)).toMatchObject({
      kind: "lines",
      caption:
        "Time until the session list shows. Lower is better. Average of 3 starts; bars: fastest and slowest.",
      axis: "Time (seconds)",
      unit: "s",
      xLabel: "Sessions in the list",
      x: ["100", "3,000"],
      runs: "3",
      series: [
        { name: "Before", meaning: "loads the whole list first" },
        { name: "In parts", meaning: "loads 200 sessions at a time" },
        { name: "When seen", meaning: "" },
      ],
    });
    expect(valuesOf(LINES)).toEqual([
      ["1 [0.9 1.1]", "4.5 [4.2 4.7]"],
      ["1 [0.9 1]", "2.8 [2.6 3.1]"],
      ["0.9 [0.9 1]", "-"],
    ]);
  });

  it("reads one column of numbers when the first column has no name", () => {
    const source = "Size.\n\n | Before\n1 chat | 318\n\nKind: bars\nAxis: Memory (MB)";
    expect(valuesOf(source)).toEqual([["318"]]);
  });

  it.each([
    ["a Markdown table", "| x | A | B |\n|---|---:|:-:|\n| 1 | 2 | |\n| 2 | 3 | 4 |"],
    ["tabs", "x\tA\tB\n1\t2\t\n2\t3\t4"],
    ["strokes and no name for x", " | A | B\n1 | 2 | -\n2 | 3 | 4"],
    ["spaces with a rule and no name for x", "   A  B\n-  --  --\n1  2  -\n2  3  4"],
  ])("reads %s, with the parts in another order", (_, table) => {
    expect(
      valuesOf(`Axis: Runs (count)\nKind: bars\n\n${table}\n\nCaption: more is better.`),
    ).toEqual([
      ["2", "3"],
      ["-", "4"],
    ]);
  });

  it("splits at one space behind a range, where a line has too few columns", () => {
    const table =
      "Products (all)  A  B  C\n10  1 (1-2)  2 (2-3)  -\n1,000 (~)  11.9 (11.1-13.0) 1.3 (1.2-1.5) -";
    expect(valuesOf(`Time. Lower is better.\n\n${table}\n\nAxis: Time (s)`)).toEqual([
      ["1 [1 2]", "11.9 [11.1 13]"],
      ["2 [2 3]", "1.3 [1.2 1.5]"],
      ["-", "-"],
    ]);
  });

  it("splits numbers at one space only where the head says how many there are", () => {
    const table = "Run  Old  New\n9    5.1  4.6\n10   5.11 4.68\n11   7.2 -";
    expect(valuesOf(`Time. Lower is better.\n\n${table}\n\nAxis: Time (s)`)).toEqual([
      ["5.1", "5.11", "7.2"],
      ["4.6", "4.68", "-"],
    ]);
    const long = "Run  Old  New\n9    5.1  4.6\n10   1 000";
    expect(readFigure(`Time. Lower is better.\n\n${long}\n\nAxis: Time (s)`).kind).toBe("refused");
  });

  it("splits at one space before a state, where a line has too few columns", () => {
    const table =
      "Work        State      Done  Since\nAll done    done       -     -\nPhone test needs you  -     -";
    expect(readFigure(`Work.\n\n${table}`)).toMatchObject({
      rows: [
        { name: "All done", state: "done" },
        { name: "Phone test", state: "needs you" },
      ],
    });
  });

  it.each([
    ["4.5 MB (4.2-4.7 MB)", "4.5 [4.2 4.7]"],
    ["4.5 (4.2–4.7)", "4.5 [4.2 4.7]"],
    ["4.5 [4.2, 4.7]", "4.5 [4.2 4.7]"],
    ["-1.2 (-1.5 to -0.9)", "-1.2 [-1.5 -0.9]"],
    ["-1.2 MB (-1.5 MB--0.9 MB)", "-1.2 [-1.5 -0.9]"],
    ["−1.2 (-1.5--0.9)", "-1.2 [-1.5 -0.9]"],
    ["4.5 ± 0.2", "4.5 [4.3 4.7]"],
    ["1,234,567 MB", "1234567"],
    ["1.5e-7", "1.5e-7"],
    ["~4.5", "~4.5"],
  ])("reads the cell %s", (cell, value) => {
    expect(valuesOf(withCell(cell))).toEqual([[value]]);
  });

  it.each(["4,5", "2 h 30 min", "5 of 8", "about 4", "4.5 (3)", "1/3"])(
    "does not guess the number of %s",
    (cell) => {
      expect(reasonOf(withCell(cell))).toContain("is not a number");
    },
  );

  it.each([
    ["in the middle", "x  A\n1  0\n2  5\n3 6\n4  8", "3 6"],
    ["at the end", "x  A\n1  0\n2  5\n3 6", "3 6"],
    ["at the start", "x  A\n1 0\n2  5\n3  6", "1 0"],
    ["with units", "x  A\n1  3 s\n2 4 s", "2 4 s"],
    ["with a range", "x  A\n1 4 s (3 s - 5 s)\n2  6 s\n3  7 s", "1 4 s (3 s - 5 s)"],
    ["in two", "x  A\n1  3\n2\n4", "2"],
  ])("does not draw a table without its torn line %s", (_, table, line) => {
    expect(reasonOf(`Time.\n\n${table}\n\nAxis: Time (s)`)).toContain(`The line "${line}"`);
  });

  it.each([
    ["Time (seconds)", "250 ms", 'the unit "ms", but Axis says "seconds"'],
    ["Time (seconds, average)", "250 s", "lines"],
    ["Load (requests per second)", "3 s", 'the unit "s", but Axis says'],
    ["Load (requests per second)", "3 req/s", "lines"],
    ["Time (seconds, minimum)", "3 min", 'the unit "min", but Axis says'],
    ["Time (ms per request)", "3 ms/req", "lines"],
    ["Memory (MB per chat)", "3 MB", "lines"],
    ["Runs that pass (percent of all)", "3%", "lines"],
    ["Cost (USD)", "$3", "lines"],
    ["Speed (GB/s)", "3 GB/s", "lines"],
  ])("compares the unit of Axis: %s with %s", (axis, cell, outcome) => {
    expect(reasonOf(withCell(cell).replace(/Axis: .*/, `Axis: ${axis}`))).toContain(outcome);
  });

  it("reads a caption right above the table", () => {
    const caption = "Time.  Lower is better.\nAverage of three runs.";
    expect(reasonOf(`${caption}\nx  A\n1  3\n\nAxis: Time (s)`)).toBe("lines");
  });

  it("reads a work list", () => {
    const figure = readFigure(`Three parts of the work.

Work         State      Done     Since
Fast list    done       12 of 12 done 14:05
Less memory  Needs you  5/8      15:40

Kind: work
Fast list: opens at once`);
    // One space between two columns: said, not drawn wrong.
    expect(figure).toMatchObject({ kind: "refused" });
    expect(
      readFigure(`Three parts of the work.

Work | State | Done | Since
Fast list | done | 12 of 12 | done 14:05
Less memory | Needs you | 5/8 | -

Fast list: opens at once
Done: steps finished so far
Paused: until the test ran`),
    ).toEqual({
      kind: "work",
      caption: "Three parts of the work.",
      rows: [
        {
          name: "Fast list",
          meaning: "opens at once",
          state: "done",
          done: { count: 12, total: 12 },
          since: "done 14:05",
        },
        {
          name: "Less memory",
          meaning: "",
          state: "needs you",
          done: { count: 5, total: 8 },
          since: "",
        },
      ],
    });
  });

  it.each([
    [LINES.slice(LINES.indexOf("Sessions in")), "The caption is missing"],
    [LINES.replace("Axis: Time (seconds)", ""), 'The line "Axis:" is missing'],
    [LINES.replace("(seconds)", ""), "Axis has no unit"],
    [
      LINES.replace("In parts: loads", "In pieces: loads"),
      '"In pieces" is explained, but no column',
    ],
    [LINES.replace("2.8 (2.6-3.1)  -", "2.8 (2.6-3.1)"), "has 3 columns, its head has 4"],
    [LINES.replace("4.5 (4.2-4.7)", "4500 ms"), "others have none"],
    [LINES.replace(/\d.*\n/g, ""), "The table is missing"],
    ["x".repeat(MAX_FIGURE_BYTES + 1), "longer than 128 KB"],
  ])("says what is missing (%#)", (source, reason) => {
    expect(reasonOf(source)).toContain(reason);
  });

  it("reads long lines of a stranger in no time", () => {
    for (const line of ["-".repeat(1e5) + "x", " ".repeat(1e5) + "x", `1  ${"9,".repeat(5e4)}`])
      expect(reasonOf(`Caption.\n\nx  A\n${line}\n`)).not.toBe("lines");
  });
});

describe("figureProblems", () => {
  const block = `\`\`\`figure\n${LINES}\n\`\`\``;

  it("wants a headline above a figure and a sentence below it", () => {
    expect(figureProblems(`**It is faster**\n\n${block}\n\nI keep that way.`)).toEqual([]);
    expect(figureProblems(`## Speed\n\nI keep that way.\n\n${block}`)).toEqual([]);
    for (const text of ["I keep that way.\n\n## Speed", "## Speed\n\n- Run all the tests"])
      expect(figureProblems(`${text}\n\n${block}`)).toHaveLength(1);
    expect(figureProblems(`## Speed\n\nI keep that way.\n\n${block}\n\n${block}`)).toMatchObject([
      { figure: 2, kind: "alone" },
    ]);
    expect(figureProblems(`Text.\n\n${block}\n\n## Next`)).toEqual([
      {
        figure: 1,
        kind: "alone",
        reason:
          "It needs a heading or a bold first line above it and a sentence below it that says what it means.",
      },
    ]);
  });

  it("counts figures as the app does and leaves other code alone", () => {
    const markdown = `# Result\n\n~~~md\n\`\`\`figure\n\`\`\`\n~~~\n\n- ${block.replaceAll("\n", "\n  ")}\n\n\`\`\`figure\nNothing\n\`\`\`\n\nThat is all.`;
    const problems = figureProblems(markdown);
    expect(problems).toMatchObject([{ figure: 2, kind: "refused" }]);
    expect(figureProblemsNote(problems)).toMatch(
      /^Figure 2 of your last answer was not drawn: The /,
    );
    expect(figureStarts(markdown).map((start) => markdown.slice(start, start + 5))).toEqual([
      "- ```",
      "```fi",
    ]);
  });
});
