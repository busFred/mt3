import type * as Electron from "electron";

import { LAPTOP_POSITION_CHANGE_CHANNEL } from "../ipc/channels.ts";

const SM_CONVERTIBLESLATEMODE = 0x2003;
const WM_SETTINGCHANGE = 0x001a;

let readMetric: Promise<() => number> | undefined;

/**
 * Whether a laptop that folds stands as a laptop. `false` alone does not mean tablet: Windows says
 * the same on a computer that cannot fold.
 */
export async function readWindowsLaptopPosition(): Promise<boolean> {
  readMetric ??= import("ffi-rs").then(({ DataType, load, open }) => {
    const library = "t3-laptop-position-user32";
    open({ library, path: "user32.dll" });
    return () =>
      load({
        library,
        funcName: "GetSystemMetrics",
        retType: DataType.I32,
        paramsType: [DataType.I32],
        paramsValue: [SM_CONVERTIBLESLATEMODE],
      });
  });
  return (await readMetric)() !== 0;
}

/**
 * Windows tells every window when a laptop is folded or opened, with the same message as for other
 * settings: Electron cannot read which one, so the page asks for the position.
 */
export function tellLaptopPositionChanges(window: Electron.BrowserWindow) {
  window.hookWindowMessage(WM_SETTINGCHANGE, () => {
    if (!window.isDestroyed()) window.webContents.send(LAPTOP_POSITION_CHANGE_CHANNEL);
  });
}
