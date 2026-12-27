import type { TrayWindowState } from "@t3tools/contracts/ipc";
import { useEffect, useState } from "react";

import { subscribeLocalStorageKey } from "../hooks/useLocalStorage";
import {
  livePins,
  orderTrayWorkspaces,
  readTrayData,
  readTrayPins,
  TRAY_DATA_KEY,
  type TrayData,
  type TrayWorkspace,
} from "./trayData";

export interface TrayView extends TrayWindowState, TrayData {
  /** As they are ordered on this opening. */
  readonly workspaces: ReadonlyArray<TrayWorkspace>;
  readonly pins: ReadonlyArray<string>;
  /** The user's own act, and so the one that moves squares while the window is open. */
  readonly setPins: (pins: ReadonlyArray<string>) => void;
}

interface Shown {
  readonly state: TrayWindowState;
  readonly data: TrayData;
  readonly pins: ReadonlyArray<string>;
}

const ordered = (data: TrayData, pins: ReadonlyArray<string>): TrayData => ({
  ...data,
  workspaces: orderTrayWorkspaces(data.workspaces, livePins(pins, data.workspaces)),
});

function look(state: TrayWindowState): Shown {
  const pins = readTrayPins();
  return { state, pins, data: ordered(readTrayData(), pins) };
}

/** What the app knows now, with every square where it was when the window opened. */
function catchUp(shown: Shown, state: TrayWindowState): Shown {
  const now = readTrayData();
  const kept = shown.data.workspaces.flatMap(
    ({ id }) => now.workspaces.find((workspace) => workspace.id === id) ?? [],
  );
  const added = now.workspaces.filter(({ id }) => !kept.some((workspace) => workspace.id === id));
  return { ...shown, state, data: { ...now, workspaces: [...kept, ...added] } };
}

/**
 * What the tray window shows: taken when it opens, so nothing moves under the pointer. Only when
 * the app gets ready meanwhile, the waiting sessions join below the squares.
 */
export function useTrayView(): TrayView | null {
  const [shown, setShown] = useState<Shown | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hears the desktop app open the window, and the app get ready
  useEffect(() => {
    const bridge = window.desktopBridge;
    const onState = (state: TrayWindowState) =>
      setShown((before) => {
        if (before === null || state.opened !== before.state.opened) return look(state);
        return state.running && !before.state.running
          ? catchUp(before, state)
          : { ...before, state };
      });
    const stopState = bridge?.onTrayWindowState?.(onState);
    const stopData = subscribeLocalStorageKey(TRAY_DATA_KEY, () =>
      setShown((before) =>
        before === null || (before.state.running && before.data.connected)
          ? before
          : catchUp(before, before.state),
      ),
    );
    void bridge?.getTrayWindowState?.().then(onState);
    return () => {
      stopState?.();
      stopData();
    };
  }, []);
  if (shown === null) return null;
  const { state, data, pins } = shown;
  return {
    ...state,
    ...data,
    pins,
    setPins: (next) =>
      setShown((before) =>
        before === null ? null : { ...before, pins: next, data: ordered(before.data, next) },
      ),
  };
}
