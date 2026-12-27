import { expect, it } from "vite-plus/test";

import { countFittingFormatItems } from "./composerFormatFit";

const groups = [0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 3];
const fitAt = (width: number) => countFittingFormatItems(groups, { width, item: 28 });

it("shows all buttons, or fewer beside the menu with the rest", () => {
  // 11 buttons of 28, 10 gaps of 2 and 3 dividers of 11.
  expect(fitAt(361)).toBe(11);
  expect(fitAt(360)).toBe(9);
  expect(fitAt(200)).toBe(5);
  expect(fitAt(20)).toBe(1);
});
