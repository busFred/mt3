import { useId, useLayoutEffect } from "react";
import { create } from "zustand";

import { useOwnerWindow } from "./lib/ownerWindow";

/**
 * Which window has what a thread can show in one only, by key. Two copies of a tool's app
 * would both call its tools. The first in each list has it.
 */
const usePlaces = create<
  Readonly<Record<string, ReadonlyArray<{ readonly id: string; readonly view: Window }>>>
>(() => ({}));

function changePlaces(
  key: string,
  change: (
    places: ReadonlyArray<{ readonly id: string; readonly view: Window }>,
  ) => ReadonlyArray<{ readonly id: string; readonly view: Window }>,
) {
  usePlaces.setState((state) => ({ [key]: change(state[key] ?? []) }));
}

/** Brings it to a window that lists it too. False when that one has it. */
export function bringHere(key: string, view: Window): boolean {
  const places = usePlaces.getState()[key] ?? [];
  const here = places.find((place) => place.view === view);
  if (!here || places[0] === here) return false;
  changePlaces(key, () => [here, ...places.filter((place) => place !== here)]);
  return true;
}

/** The other window that has it, which is the one that had it first; null while it is here. */
export function usePlaceElsewhere(key: string): Window | null {
  const id = useId();
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists this mounted copy among the windows that can have it
  useLayoutEffect(() => {
    const place = { id, view };
    changePlaces(key, (places) => [...places, place]);
    return () => changePlaces(key, (places) => places.filter((entry) => entry !== place));
  }, [id, key, view]);
  return usePlaces((state) => {
    const places = state[key] ?? [];
    return places.length === 0 || places[0]!.id === id ? null : places[0]!.view;
  });
}
