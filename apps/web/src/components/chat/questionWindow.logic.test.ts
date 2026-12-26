import { describe, expect, it } from "vite-plus/test";

import {
  dragBox,
  fitAnswerShare,
  fitBox,
  questionWindowArea,
  standardBox,
} from "./questionWindow.logic";

const area = questionWindowArea({ width: 1400, height: 900 }, 40);

describe("the question window", () => {
  it("fits back into a smaller app window, below the system's buttons", () => {
    const large = { x: 700, y: 500, width: 690, height: 390 };
    const small = questionWindowArea({ width: 800, height: 600 }, 40);
    expect(fitBox(large, small)).toEqual({ x: 102, y: 202, width: 690, height: 390 });
    expect(fitBox({ x: -50, y: 0, width: 100, height: 100 }, small)).toEqual({
      x: 8,
      y: 40,
      width: 480,
      height: 320,
    });
    const tiny = questionWindowArea({ width: 400, height: 300 }, 40);
    expect(fitBox(large, tiny)).toEqual(tiny);
  });

  it("keeps the opposite edge while an edge or corner is dragged", () => {
    const box = { x: 100, y: 100, width: 600, height: 400 };
    expect(dragBox(box, "nw", -500, 30, area)).toEqual({ x: 8, y: 130, width: 692, height: 370 });
    expect(dragBox(box, "w", 500, 0, area)).toEqual({ x: 220, y: 100, width: 480, height: 400 });
    expect(dragBox(box, "se", 9999, 9999, area)).toEqual({
      x: 100,
      y: 100,
      width: 1292,
      height: 792,
    });
    expect(dragBox(box, "move", 9999, -999, area)).toEqual({ ...box, x: 792, y: 40 });
  });

  it("has a standard size in the middle and keeps both parts usable", () => {
    expect(standardBox(area)).toEqual({ x: 124, y: 82, width: 1152, height: 768 });
    expect(fitAnswerShare(0.95, 1000, "row")).toBe(0.8);
    expect(fitAnswerShare(0.1, 300, "row")).toBe(0.5);
  });
});
