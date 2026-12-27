import type { WorkspaceTaskbarMark } from "@t3tools/contracts/ipc";
import { workspaceMark, type WorkspaceRecord } from "@t3tools/shared/workspaces";

import { T3_WORDMARK_PATH } from "../components/t3WordmarkPath";

type Marked = Pick<WorkspaceRecord, "id" | "name" | "color">;

/** From 16 px in a menu to 256 px, at the scales Windows draws its taskbar. */
const TASKBAR_SIZES = [16, 20, 24, 32, 40, 48, 64, 256];
/** Below this the T3 mark is a smudge, and the two letters take the whole picture. */
const MIN_SIZE_WITH_MARK = 24;
// As `T3Wordmark` crops the path.
const MARK = { x: 15.5309, y: 37, width: 94.3941 };

function drawPicture(workspace: Marked, size: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) return canvas;
  const { color, letters } = workspaceMark(workspace);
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
  context.fillStyle = color;
  context.fillRect(corner, corner, tile, tile);
  context.fillStyle = "#ffffff";
  context.font = `700 ${String(tile * 0.58)}px "Segoe UI", sans-serif`;
  context.textAlign = "center";
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(letters);
  const baseline = corner + (tile + actualBoundingBoxAscent - actualBoundingBoxDescent) / 2;
  context.fillText(letters, corner + tile / 2, baseline, tile * 0.86);
  return canvas;
}

export const workspaceTaskbarMark = async (workspace: Marked): Promise<WorkspaceTaskbarMark> => ({
  id: workspace.id,
  name: workspace.name,
  icons: await Promise.all(
    TASKBAR_SIZES.map(async (size) => {
      const blob = await new Promise<Blob | null>((resolve) =>
        drawPicture(workspace, size).toBlob(resolve, "image/png"),
      );
      if (blob === null) throw new Error("The workspace's picture could not be drawn.");
      return { size, png: new Uint8Array(await blob.arrayBuffer()) };
    }),
  ),
});
