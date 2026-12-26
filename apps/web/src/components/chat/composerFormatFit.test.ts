import { expect, it } from "vite-plus/test";

import { countFittingFormatItems } from "./composerFormatFit";

const groups = [0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 3];
const fitAt = (width: number) => countFittingFormatItems(groups, { width, item: 28, assist: 80 });

it("shows all buttons, then fewer beside List assist, then List assist goes too", () => {
  // 11 buttons of 28, 10 gaps of 2, 3 dividers of 11, and List assist with its gap.
  expect(fitAt(361 + 88)).toEqual({ count: 11, assist: true });
  expect(fitAt(361 + 87)).toEqual({ count: 9, assist: true });
  expect(fitAt(200)).toEqual({ count: 5, assist: false });
  expect(fitAt(20)).toEqual({ count: 1, assist: false });
});
