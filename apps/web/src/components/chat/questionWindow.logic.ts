/** All in CSS pixels of the app's window. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** `n`, `se` and so on, or `move` for the whole box. */
export type BoxHandle = "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw" | "move";

const MARGIN = 8;
const SMALLEST = { width: 480, height: 320 };
const STANDARD = { width: 1152, height: 768 };
const STANDARD_MARGIN = 16;
/** What each side of the line between text and answers keeps. */
const SMALLEST_PART = { row: 200, column: 110 };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** The room for the box: the app's window below its title bar, where the system's buttons are. */
export function questionWindowArea(
  viewport: { readonly width: number; readonly height: number },
  titleBarHeight: number,
): Box {
  const y = Math.max(MARGIN, titleBarHeight);
  return {
    x: MARGIN,
    y,
    width: viewport.width - 2 * MARGIN,
    height: viewport.height - y - MARGIN,
  };
}

/** The nearest box that is large enough and wholly in the area. A small area makes it smaller still. */
export function fitBox(box: Box, area: Box): Box {
  const width = clamp(box.width, Math.min(SMALLEST.width, area.width), area.width);
  const height = clamp(box.height, Math.min(SMALLEST.height, area.height), area.height);
  return {
    x: clamp(box.x, area.x, area.x + area.width - width),
    y: clamp(box.y, area.y, area.y + area.height - height),
    width,
    height,
  };
}

export function standardBox(area: Box): Box {
  const width = Math.min(STANDARD.width, area.width - 2 * (STANDARD_MARGIN - MARGIN));
  const height = Math.min(STANDARD.height, area.height - 2 * (STANDARD_MARGIN - MARGIN));
  return fitBox(
    {
      x: area.x + (area.width - width) / 2,
      y: area.y + (area.height - height) / 2,
      width,
      height,
    },
    area,
  );
}

/** The box after its handle moved by `dx` and `dy`; the opposite edge stays where it is. */
export function dragBox(box: Box, handle: BoxHandle, dx: number, dy: number, area: Box): Box {
  if (handle === "move") return fitBox({ ...box, x: box.x + dx, y: box.y + dy }, area);
  const smallest = {
    width: Math.min(SMALLEST.width, area.width),
    height: Math.min(SMALLEST.height, area.height),
  };
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  let { x, y } = box;
  let farRight = right;
  let farBottom = bottom;
  if (handle.includes("w")) x = clamp(box.x + dx, area.x, right - smallest.width);
  if (handle.includes("e")) {
    farRight = clamp(right + dx, box.x + smallest.width, area.x + area.width);
  }
  if (handle.includes("n")) y = clamp(box.y + dy, area.y, bottom - smallest.height);
  if (handle.includes("s")) {
    farBottom = clamp(bottom + dy, box.y + smallest.height, area.y + area.height);
  }
  return { x, y, width: farRight - x, height: farBottom - y };
}

/** The part of the window for the answers, so that neither side gets too small. */
export function fitAnswerShare(
  share: number,
  size: number,
  direction: keyof typeof SMALLEST_PART,
): number {
  const smallest = Math.min(0.5, SMALLEST_PART[direction] / size);
  return clamp(share, smallest, 1 - smallest);
}
