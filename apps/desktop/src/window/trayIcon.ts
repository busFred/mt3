import type { TrayMark } from "@t3tools/contracts/ipc";
import * as Electron from "electron";

/** Between black and white, so the app's black and white icon turns gray too. */
const GRAY = 90;
const KEPT = 0.4;

// Electron's bitmaps hold blue, green, red and alpha, with the colors multiplied by the alpha.
function turnGray(bitmap: Buffer) {
  for (let at = 0; at < bitmap.length; at += 4) {
    const light = 0.11 * bitmap[at]! + 0.59 * bitmap[at + 1]! + 0.3 * bitmap[at + 2]!;
    bitmap.fill(Math.round(light * KEPT + (GRAY * bitmap[at + 3]!) / 255), at, at + 3);
  }
}

function layOver(bitmap: Buffer, over: Buffer) {
  for (let at = 0; at < bitmap.length; at += 1) {
    const hidden = over[at - (at % 4) + 3]! / 255;
    bitmap[at] = Math.round(over[at]! + bitmap[at]! * (1 - hidden));
  }
}

/** The app's icon with the number of waiting sessions, and gray while nothing is connected. */
export function trayIcon(
  path: string,
  size: number,
  { connected, badges }: Pick<TrayMark, "connected" | "badges">,
): Electron.NativeImage {
  const resize = { width: size, height: size, quality: "best" } as const;
  const image = Electron.nativeImage.createFromPath(path).resize(resize);
  const bySize = badges.toSorted((a, b) => a.size - b.size);
  const badge = bySize.find((each) => each.size >= size) ?? bySize.at(-1);
  if (image.isEmpty() || (connected && badge === undefined)) return image;
  const bitmap = image.toBitmap();
  if (!connected) turnGray(bitmap);
  if (badge !== undefined) {
    const picture = Electron.nativeImage.createFromBuffer(Buffer.from(badge.png));
    const over = (badge.size === size ? picture : picture.resize(resize)).toBitmap();
    if (over.length === bitmap.length) layOver(bitmap, over);
  }
  return Electron.nativeImage.createFromBitmap(bitmap, { width: size, height: size });
}
