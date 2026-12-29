import { expect, it } from "vite-plus/test";
import { isTabletPosition } from "./WindowsTabletMode.ts";

const folded = {
  touchPoints: 10,
  docked: false,
  rotationState: 0,
  platformRole: 2,
  laptopPosition: false,
};

it("counts a folded touch laptop as a tablet, and nothing else", () => {
  expect(isTabletPosition(folded)).toBe(true);
  // A convertible in laptop position, as measured on one.
  expect(isTabletPosition({ ...folded, laptopPosition: true, rotationState: 128 })).toBe(false);
  // Windows reports no laptop position on a desktop computer either.
  expect(isTabletPosition({ ...folded, platformRole: 1 })).toBe(false);
  expect(isTabletPosition({ ...folded, touchPoints: 0 })).toBe(false);
  expect(isTabletPosition({ ...folded, docked: true })).toBe(false);
});
