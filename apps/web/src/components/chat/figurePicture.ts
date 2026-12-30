import type { Figure } from "@t3tools/shared/figure";
import {
  drawFigure,
  FIGURE_FONT,
  type FigureDrawingOptions,
  figureSvg,
  type MeasureFigureText,
} from "@t3tools/shared/figureDrawing";

let context: CanvasRenderingContext2D | null = null;

export const measureFigureText =
  (sansFont: string): MeasureFigureText =>
  (text, { size, isBold, isSans }) => {
    context ??= document.createElement("canvas").getContext("2d");
    if (context === null) return text.length * size * 0.5;
    context.font = `${isBold ? (isSans ? 600 : 700) : 400} ${size}px ${isSans ? sansFont : FIGURE_FONT}`;
    return context.measureText(text).width;
  };

const EDGE = 12;
const SCALE = 3;

/** The whole sheet with its caption, drawn again: a picture has no letters of the page's own fonts. */
export async function figurePng(
  figure: Figure,
  options: Pick<FigureDrawingOptions, "width" | "number" | "hidden" | "colors">,
): Promise<Blob> {
  const sansFont = "system-ui, sans-serif";
  const drawing = drawFigure(figure, {
    ...options,
    sansFont,
    measure: measureFigureText(sansFont),
  });
  const width = Math.ceil(drawing.width) + 2 * EDGE;
  const height = drawing.height + 2 * EDGE;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/><g transform="translate(${EDGE} ${EDGE})">${figureSvg(drawing.svg)}</g></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width * SCALE;
    canvas.height = height * SCALE;
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) => (png ? resolve(png) : reject(new Error("The figure is too large for a picture."))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
