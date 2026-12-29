import type { Display, Rectangle, Size } from "electron";

const GAP = 10;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

/**
 * The far end of the panel, where tray icons stand, as a point to place the window at. For Linux,
 * which tells neither the icon's place nor, over a panel, where the mouse is now.
 */
export function panelEnd({ bounds, workArea }: Pick<Display, "bounds" | "workArea">): Rectangle {
  const right = workArea.x + workArea.width;
  const bottom = workArea.y + workArea.height;
  const boundsRight = bounds.x + bounds.width;
  const boundsBottom = bounds.y + bounds.height;
  const at = (x: number, y: number) => ({ x, y, width: 0, height: 0 });
  if (boundsBottom > bottom) return at(right, boundsBottom);
  if (workArea.y > bounds.y) return at(right, bounds.y);
  if (boundsRight > right) return at(boundsRight, bottom);
  if (workArea.x > bounds.x) return at(bounds.x, bottom);
  return at(right, bottom);
}

/**
 * Where the tray window goes: at the edge of the work area the icon stands at, level with the icon.
 * The icon is in the taskbar, so outside the work area, or in the taskbar's small overflow window,
 * which is inside it. A point serves as an icon without a size.
 */
export function trayWindowPlace(icon: Rectangle, size: Size, workArea: Rectangle): Rectangle {
  const width = Math.min(size.width, workArea.width - 2 * GAP);
  const height = Math.min(size.height, workArea.height - 2 * GAP);
  const middle = { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 };
  const left = workArea.x + GAP;
  const top = workArea.y + GAP;
  const right = workArea.x + workArea.width - width - GAP;
  const bottom = workArea.y + workArea.height - height - GAP;
  // How far each edge is, below 0 for one the icon is past. The bottom comes first in a tie.
  const [nearest] = [
    { edge: "bottom", distance: workArea.y + workArea.height - middle.y },
    { edge: "top", distance: middle.y - workArea.y },
    { edge: "right", distance: workArea.x + workArea.width - middle.x },
    { edge: "left", distance: middle.x - workArea.x },
  ].toSorted((a, b) => a.distance - b.distance);
  const x = Math.round(clamp(middle.x - width / 2, left, right));
  const y = Math.round(clamp(middle.y - height / 2, top, bottom));
  switch (nearest?.edge) {
    case "top":
      return { x, y: top, width, height };
    case "right":
      return { x: right, y, width, height };
    case "left":
      return { x: left, y, width, height };
    default:
      return { x, y: bottom, width, height };
  }
}
