import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";

const FINGER_ROOM_ATTRIBUTE = "data-finger-room";
/** Once seen, so an app or window that opens on the folded laptop knows it too. */
const FOLDS_STORAGE_KEY = "t3code:laptop-folds:v1";
/** Windows can still give the old position at the moment it reports a change. */
const POSITION_SETTLED_MS = 1000;

const listeners = new Set<() => void>();
const isRoomy = () => document.documentElement.hasAttribute(FINGER_ROOM_ATTRIBUTE);

/**
 * Marks the page while its rows and buttons have room for a finger: on a tablet, or a laptop folded
 * into one. Only the position decides, never what touches the screen, so nothing moves under a tap.
 * Windows with a dragged-out tab copy the mark from this page.
 */
export function trackFingerRoom(): () => void {
  const root = document.documentElement;
  const coarse = window.matchMedia("(pointer: coarse)");
  const bridge = window.desktopBridge;
  let settledTimer: number | undefined;

  const show = (tablet: boolean) => {
    if (isRoomy() === tablet) return;
    root.toggleAttribute(FINGER_ROOM_ATTRIBUTE, tablet);
    for (const listener of listeners) listener();
  };
  const check = async () => {
    const laptop = await bridge?.isInLaptopPosition?.().catch(() => null);
    // Windows says "no laptop" on a desktop computer too, so that counts only where it ever said yes.
    const folds = readLocalStorageValue(FOLDS_STORAGE_KEY, false, Schema.Boolean);
    if (laptop && !folds)
      writeLocalStorageValue(FOLDS_STORAGE_KEY, true, false, Schema.Boolean, {
        keepRejected: true,
      });
    show(!laptop && (coarse.matches || (folds && laptop === false)));
  };
  const checkSettled = () => {
    window.clearTimeout(settledTimer);
    settledTimer = window.setTimeout(() => void check(), POSITION_SETTLED_MS);
  };
  const onPosition = () => {
    checkSettled();
    void check();
  };

  show(coarse.matches);
  void check();
  // The media query can miss a flip: Chromium asks Windows once, and may get the old position.
  coarse.addEventListener("change", onPosition);
  const stopBridge = bridge?.onLaptopPositionChange?.(onPosition);
  // Flipped while the computer slept.
  const stopResume = bridge?.onSystemResume?.(onPosition);
  window.addEventListener("focus", checkSettled);
  return () => {
    window.clearTimeout(settledTimer);
    coarse.removeEventListener("change", onPosition);
    stopBridge?.();
    stopResume?.();
    window.removeEventListener("focus", checkSettled);
    show(false);
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** For a size that code decides; styles use the `finger` and `pointer-coarse` variants. */
export const useFingerRoom = () => useSyncExternalStore(subscribe, isRoomy, () => false);
