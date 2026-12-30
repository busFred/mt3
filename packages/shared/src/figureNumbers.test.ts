import { describe, expect, it } from "vite-plus/test";

import { binValues, boxValues, contourLines, linearTicks, logTicks } from "./figureNumbers.ts";

describe("binValues", () => {
  it("counts each value once, one on an edge in the bin above it", () => {
    const { bins } = binValues([0, 1, 1, 2, 2, 2, 3, 3, 4, 5]);
    expect(bins.map(({ from, count }) => [from, count])).toEqual([
      [0, 3],
      [2, 5],
      [4, 2],
    ]);
  });

  it.each([
    ["equal", [5, 5, 5]],
    ["one", [0]],
    ["below zero", [-0.3, -0.2, -0.1]],
    ["far out", [...Array.from({ length: 99 }, (_, index) => index / 100), 1e9]],
  ])("keeps all of %s values in few bins", (_, values) => {
    const { bins } = binValues(values);
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(values.length);
    expect(bins.length).toBeLessThanOrEqual(41);
  });
});

it("finds the middle half between two values where needed", () => {
  expect(boxValues([9, 1, 3, 2])).toEqual({
    low: 1,
    lower: 1.75,
    middle: 2.5,
    upper: 4.5,
    high: 9,
  });
});

it.each([
  [1, 1000, ["1", "10", "100", "1,000"]],
  [0.002, 0.7, ["0.001", "0.01", "0.1", "1"]],
  [2, 9, ["2", "5", "10"]],
  [3e-9, 5e-7, ["1e-9", "1e-8", "1e-7", "1e-6"]],
])("steps by tens from %f to %f", (min, max, texts) => {
  const { low, high, ticks } = logTicks(min, max, 6);
  expect(ticks.map((tick) => tick.text)).toEqual(texts);
  expect(low <= min && high >= max).toBe(true);
});

it("writes round steps without the errors of adding them up", () => {
  expect(linearTicks(0, 0.3, 3).ticks.map((tick) => tick.text)).toEqual([
    "0.0",
    "0.1",
    "0.2",
    "0.3",
  ]);
});

describe("contourLines", () => {
  const lines = (rows: number[][], level: number) =>
    contourLines(rows.flat(), rows[0]!.length, rows.length, level, 1000);

  it("runs between two cells in proportion to their values", () => {
    expect(
      lines(
        [
          [0, 4],
          [0, 4],
        ],
        1,
      ),
    ).toEqual([
      [
        [0.25, 0],
        [0.25, 1],
      ],
    ]);
  });

  it("closes a ring around a peak and stops at a missing cell", () => {
    const peak = [
      [0, 0, 0],
      [0, 2, 0],
      [0, 0, 0],
    ];
    const [ring] = lines(peak, 1)!;
    expect(ring).toHaveLength(5);
    expect(ring![0]).toEqual(ring!.at(-1));
    const [open] = lines([[NaN, 0, 0], peak[1]!, peak[2]!], 1)!;
    expect(open![0]).not.toEqual(open!.at(-1));
  });

  it("gives up on values that jump everywhere", () => {
    const noise = Array.from({ length: 80 }, (_, row) =>
      Array.from({ length: 80 }, (_, column) => (row + column) % 2),
    );
    expect(lines(noise, 0.5)).toBeNull();
  });
});
