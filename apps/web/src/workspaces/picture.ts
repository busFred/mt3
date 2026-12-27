import type { TrayMark, WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { workspaceMark, type WorkspaceRecord } from "@t3tools/shared/workspaces";

import { T3_WORDMARK_PATH, T3_WORDMARK_VIEWBOX } from "../components/t3WordmarkPath";

type Marked = Pick<WorkspaceRecord, "id" | "name" | "color">;

/** From 16 px in a menu to 256 px, at the scales Windows draws its taskbar. */
const TASKBAR_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
/** Below this the T3 mark is a smudge, and the two letters take the whole picture. */
const MIN_SIZE_WITH_MARK = 24;
const MARK = T3_WORDMARK_VIEWBOX;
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

function drawMark(
  context: CanvasRenderingContext2D,
  color: string,
  { x, y, width }: { readonly x: number; readonly y: number; readonly width: number },
) {
  context.save();
  context.translate(x, y);
  context.scale(width / MARK.width, width / MARK.width);
  context.translate(-MARK.x, -MARK.y);
  context.fillStyle = color;
  const mark = new Path2D(T3_WORDMARK_PATH);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas, not an array
  context.fill(mark);
  context.restore();
}

function drawPicture(context: CanvasRenderingContext2D, workspace: Marked, size: number) {
  const withMark = size >= MIN_SIZE_WITH_MARK;
  const tile = withMark ? Math.round(size * 0.6) : size;
  const corner = size - tile;
  if (withMark) {
    context.fillStyle = "#111111";
    context.fillRect(0, 0, size, size);
    drawMark(context, "#ffffff", { x: size * 0.1, y: size * 0.12, width: size * 0.5 });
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

/** As the app's own icon, for the whole of it in a color. */
const ICON = { radius: 0.22, mark: 0.78 };

/**
 * That sessions wait, to lie over the tray icon: yellow while one asks something, green while they
 * have only finished. A number would cover the T3 at 16 px, so it stands in the hint and the window.
 */
export const trayBadge = (
  mark: ClientSettings["trayIconMark"],
  asks: boolean,
): Promise<TrayMark["badges"]> =>
  Promise.all(
    TRAY_SIZES.map(async (size) => ({
      size,
      png: await drawPng(size, (context) => {
        const color = asks ? "#facc15" : "#16a34a";
        const disc = (radius: number, fill: string) => {
          const center = size - Math.round(size * 0.18);
          context.beginPath();
          context.arc(center, center, radius, 0, 2 * Math.PI);
          context.fillStyle = fill;
          context.fill();
        };
        if (mark === "dot") {
          const radius = size * 0.18;
          disc(radius + Math.max(1, size / 24), "#111111");
          disc(radius, color);
          return;
        }
        context.beginPath();
        context.roundRect(0, 0, size, size, size * ICON.radius);
        context.fillStyle = color;
        context.fill();
        drawMark(context, asks ? "#111111" : "#ffffff", {
          x: (size * (1 - ICON.mark)) / 2,
          y: (size - (size * ICON.mark * MARK.height) / MARK.width) / 2,
          width: size * ICON.mark,
        });
      }),
    })),
  );
