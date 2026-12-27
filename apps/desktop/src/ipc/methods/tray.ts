import { TrayMark, TrayOpenTarget } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopTray from "../../window/DesktopTray.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const setTrayMark = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_TRAY_MARK_CHANNEL,
  payload: TrayMark,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.tray.setMark")(function* (mark, event) {
    const main = yield* (yield* ElectronWindow.ElectronWindow).main;
    if (Option.isNone(main) || main.value.webContents.id !== event?.sender.id) return;
    yield* (yield* DesktopTray.DesktopTray).setMark(mark);
  }),
});

export const getTrayWindowState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_TRAY_WINDOW_STATE_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Struct({
    opened: Schema.Number,
    serviceWaitingSince: Schema.NullOr(Schema.Number),
    running: Schema.Boolean,
  }),
  handler: Effect.fn("desktop.ipc.tray.windowState")(function* () {
    return yield* (yield* DesktopTray.DesktopTray).windowState;
  }),
});

export const fitTrayWindow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.FIT_TRAY_WINDOW_CHANNEL,
  payload: Schema.Finite,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.tray.fitWindow")(function* (pageHeight) {
    yield* (yield* DesktopTray.DesktopTray).fitWindow(pageHeight);
  }),
});

export const closeTrayWindow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CLOSE_TRAY_WINDOW_CHANNEL,
  payload: Schema.Undefined,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.tray.closeWindow")(function* () {
    yield* (yield* DesktopTray.DesktopTray).closeWindow;
  }),
});

export const openFromTray = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.OPEN_FROM_TRAY_CHANNEL,
  payload: TrayOpenTarget,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.tray.open")(function* (target) {
    yield* (yield* DesktopTray.DesktopTray).open(target);
  }),
});
