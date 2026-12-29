import { TRAY_SQUARES } from "@t3tools/shared/workspaces";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";

/**
 * What the tray window shows. The main window's page saves it, so the small window needs no
 * connection of its own and has the workspaces also while the app still starts.
 */
const TrayWorkspace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  color: Schema.String,
  letters: Schema.String,
  /** Its sessions that stand still until the user answers. */
  waiting: Schema.Number,
  /** Its sessions that are done, with a result the user has not seen. */
  finished: Schema.Number,
  /** When the user last worked in its window on this computer. */
  usedAt: Schema.NullOr(Schema.String),
});
export type TrayWorkspace = typeof TrayWorkspace.Type;

const TraySession = Schema.Struct({
  threadKey: Schema.String,
  title: Schema.String,
  kind: Schema.Literals(["approval", "input", "beside", "action", "request", "finished"]),
  since: Schema.NullOr(Schema.String),
  /** The workspaces that hold it. Without one it belongs to the main window. */
  workspaceIds: Schema.Array(Schema.String),
});
export type TraySession = typeof TraySession.Type;

/** The others have only finished. */
export const asksSomething = ({ kind }: Pick<TraySession, "kind">) => kind !== "finished";

const TrayData = Schema.Struct({
  connected: Schema.Boolean,
  workspaces: Schema.Array(TrayWorkspace),
  sessions: Schema.Array(TraySession),
});
export type TrayData = typeof TrayData.Type;

export const TRAY_DATA_KEY = "t3code:tray-window:v2";
export const TRAY_PINS_KEY = "t3code:tray-pins:v1";
const NO_DATA: TrayData = { connected: false, workspaces: [], sessions: [] };
const Pins = Schema.Array(Schema.String);

export const readTrayData = (): TrayData => readLocalStorageValue(TRAY_DATA_KEY, NO_DATA, TrayData);
export const writeTrayData = (data: TrayData) =>
  writeLocalStorageValue(TRAY_DATA_KEY, data, NO_DATA, TrayData);

/** The workspaces pinned to the tray window on this computer, in the user's own order. */
export const readTrayPins = (): ReadonlyArray<string> =>
  readLocalStorageValue(TRAY_PINS_KEY, [], Pins);
export const writeTrayPins = (pins: ReadonlyArray<string>) =>
  writeLocalStorageValue(TRAY_PINS_KEY, pins, [], Pins);

/**
 * The order of the workspaces in the tray window and the icon's menu, where only the first few are
 * in sight: those that ask something, then those with finished sessions, the pinned ones, and the
 * ones used last.
 */
export function orderTrayWorkspaces<
  T extends Pick<TrayWorkspace, "id" | "name" | "waiting" | "finished" | "usedAt">,
>(workspaces: ReadonlyArray<T>, pins: ReadonlyArray<string>): ReadonlyArray<T> {
  const pinned = ({ id }: T) => pins.indexOf(id) + 1 || Infinity;
  const byNumber = (a: number, b: number) => (a === b ? 0 : a - b);
  return workspaces.toSorted(
    (a, b) =>
      Number(b.waiting > 0) - Number(a.waiting > 0) ||
      Number(b.finished > 0) - Number(a.finished > 0) ||
      byNumber(pinned(a), pinned(b)) ||
      (b.usedAt ?? "").localeCompare(a.usedAt ?? "") ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
}

/** A deleted workspace keeps no place among the pins. */
export const livePins = (
  pins: ReadonlyArray<string>,
  workspaces: ReadonlyArray<Pick<TrayWorkspace, "id">>,
): ReadonlyArray<string> => pins.filter((pin) => workspaces.some(({ id }) => id === pin));

export const canPin = (pins: ReadonlyArray<string>) => pins.length < TRAY_SQUARES;

/** Moves a pin to the place of another one, which gives way toward where it came from. */
export function movePin(
  pins: ReadonlyArray<string>,
  id: string,
  to: string,
): ReadonlyArray<string> {
  const place = pins.indexOf(to);
  if (place < 0 || !pins.includes(id)) return pins;
  return pins.filter((pin) => pin !== id).toSpliced(place, 0, id);
}
