import { describe, expect, it } from "vite-plus/test";

import { panelEnd, trayWindowPlace } from "./trayWindowPlace.ts";

const size = { width: 348, height: 400 };
const icon = (x: number, y: number) => ({ x, y, width: 24, height: 24 });

describe("trayWindowPlace", () => {
  it.each([
    ["bottom", icon(1700, 1048), { x: 0, y: 0, width: 1920, height: 1040 }, { x: 1538, y: 630 }],
    ["top", icon(1700, 8), { x: 0, y: 40, width: 1920, height: 1040 }, { x: 1538, y: 50 }],
    ["left", icon(18, 900), { x: 60, y: 0, width: 1860, height: 1080 }, { x: 70, y: 670 }],
    ["right", icon(1878, 900), { x: 0, y: 0, width: 1860, height: 1080 }, { x: 1502, y: 670 }],
    // The overflow window opens above the taskbar, inside the work area.
    [
      "behind arrow",
      icon(1640, 960),
      { x: 0, y: 0, width: 1920, height: 1040 },
      { x: 1478, y: 630 },
    ],
    [
      "second screen",
      icon(-300, 1048),
      { x: -1920, y: 0, width: 1920, height: 1040 },
      { x: -462, y: 630 },
    ],
  ])("stands beside the taskbar at the icon: %s", (_name, at, workArea, place) => {
    expect(trayWindowPlace(at, size, workArea)).toEqual({ ...place, ...size });
  });

  it("gets lower rather than leave a small screen", () => {
    expect(trayWindowPlace(icon(700, 580), size, { x: 0, y: 0, width: 800, height: 300 })).toEqual({
      x: 442,
      y: 10,
      width: 348,
      height: 280,
    });
  });
});

describe("panelEnd", () => {
  const bounds = { x: 1080, y: 420, width: 1920, height: 1080 };
  it.each([
    ["below", { ...bounds, height: 1040 }, { x: 2642, y: 1050 }],
    ["above", { ...bounds, y: 460, height: 1040 }, { x: 2642, y: 470 }],
    ["at the right", { ...bounds, width: 1860 }, { x: 2582, y: 1090 }],
    ["at the left", { ...bounds, x: 1140, width: 1860 }, { x: 1150, y: 1090 }],
    ["nowhere", bounds, { x: 2642, y: 1090 }],
  ])("puts the window at the end of the panel: %s", (_name, workArea, place) => {
    expect(trayWindowPlace(panelEnd({ bounds, workArea }), size, workArea)).toEqual({
      ...place,
      ...size,
    });
  });
});
