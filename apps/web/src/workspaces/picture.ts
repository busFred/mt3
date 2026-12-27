import type { TrayMark, WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import { workspaceMark, type WorkspaceRecord } from "@t3tools/shared/workspaces";

import { T3_WORDMARK_PATH } from "../components/t3WordmarkPath";

type Marked = Pick<WorkspaceRecord, "id" | "name" | "color">;

/** From 16 px in a menu to 256 px, at the scales Windows draws its taskbar. */
const TASKBAR_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
/** Below this the T3 mark is a smudge, and the two letters take the whole picture. */
const MIN_SIZE_WITH_MARK = 24;
// As `T3Wordmark` crops the path.
const MARK = { x: 15.5309, y: 37, width: 94.3941 };
/** A menu shows 16 px, drawn for a screen of twice the points. */
const MENU_SIZE = 32;
/** The tray icon at the scales Windows draws it, and 32 px on Linux. */
const TRAY_SIZES = [16, 20, 24, 28, 32, 40, 48, 64];

async function drawPng(
  size: number,
  draw: (context: CanvasRenderingContext2D) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context !== null) draw(context);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob === null) throw new Error("The picture could not be drawn.");
  return new Uint8Array(await blob.arrayBuffer());
}

/** Text in the middle of a square, by the ink of its letters. */
function drawCentered(
  context: CanvasRenderingContext2D,
  text: string,
  square: { readonly x: number; readonly y: number; readonly size: number },
  { share, color }: { readonly share: number; readonly color: string },
) {
  const { x, y, size } = square;
  context.fillStyle = color;
  context.font = `700 ${String(size * share)}px "Segoe UI", sans-serif`;
  context.textAlign = "center";
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(text);
  const baseline = y + (size + actualBoundingBoxAscent - actualBoundingBoxDescent) / 2;
  context.fillText(text, x + size / 2, baseline, size * 0.86);
}

function drawTile(
  context: CanvasRenderingContext2D,
  { color, letters }: ReturnType<typeof workspaceMark>,
  square: { readonly x: number; readonly y: number; readonly size: number },
) {
  context.fillStyle = color;
  context.fillRect(square.x, square.y, square.size, square.size);
  drawCentered(context, letters, square, { share: 0.58, color: "#ffffff" });
}

function drawPicture(context: CanvasRenderingContext2D, workspace: Marked, size: number) {
  const withMark = size >= MIN_SIZE_WITH_MARK;
  const tile = withMark ? Math.round(size * 0.6) : size;
  const corner = size - tile;
  if (withMark) {
    context.fillStyle = "#111111";
    context.fillRect(0, 0, size, size);
    context.save();
    context.translate(size * 0.1, size * 0.12);
    const scale = (size * 0.5) / MARK.width;
    context.scale(scale, scale);
    context.translate(-MARK.x, -MARK.y);
    context.fillStyle = "#ffffff";
    const mark = new Path2D(T3_WORDMARK_PATH);
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas, not an array
    context.fill(mark);
    context.restore();
  }
  drawTile(context, workspaceMark(workspace), { x: corner, y: corner, size: tile });
}

export const workspaceTaskbarMark = async (workspace: Marked): Promise<WorkspaceTaskbarMark> => ({
  id: workspace.id,
  name: workspace.name,
  icons: await Promise.all(
    TASKBAR_SIZES.map(async (size) => ({
      size,
      png: await drawPng(size, (context) => drawPicture(context, workspace, size)),
    })),
  ),
});

export const workspaceMenuPicture = (mark: ReturnType<typeof workspaceMark>) =>
  drawPng(MENU_SIZE, (context) => drawTile(context, mark, { x: 0, y: 0, size: MENU_SIZE }));

/**
 * The number of waiting sessions, for the lower right of the tray icon: yellow while one asks
 * something, green while they have only finished.
 */
export const trayBadge = (count: number, asks: boolean): Promise<TrayMark["badges"]> =>
  Promise.all(
    TRAY_SIZES.map(async (size) => ({
      size,
      png: await drawPng(size, (context) => {
        // Digits lower than this are no longer read at 16 px.
        const box = Math.round(size * 0.69);
        const line = Math.max(1, Math.round(size / 24));
        const corner = size - box;
        context.fillStyle = "#111111";
        context.fillRect(corner, corner, box, box);
        context.fillStyle = asks ? "#facc15" : "#10b981";
        context.fillRect(corner + line, corner + line, box - 2 * line, box - 2 * line);
        const square = { x: corner, y: corner, size: box };
        const text = count > 9 ? "9+" : String(count);
        drawCentered(context, text, square, { share: count > 9 ? 0.66 : 0.86, color: "#111111" });
      }),
    })),
  );
