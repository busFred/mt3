import { useState } from "react";

import { PAGE_SIZE } from "./StatusParts";
import type { StatusState, StatusView } from "./statusTree.logic";

interface Kept extends StatusView {
  /** Of long lists, how many rows the reader asked for. */
  readonly limits: Readonly<Record<string, number>>;
}
const START: Kept = { folded: new Set(), opened: new Set(), only: null, limits: {} };
const KEPT_PAGES = 20;

/** How each page was left, for when its tab is in front again: only the front tab is mounted. */
const lastRead = new Map<string, Kept>();

const toggled = (keys: ReadonlySet<string>, key: string) => {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** What the reader folded, opened and asked for on one page. */
export function useStatusReading(pageKey: string) {
  const [view, setView] = useState(() => lastRead.get(pageKey) ?? START);
  const change = (next: Kept) => {
    lastRead.delete(pageKey);
    lastRead.set(pageKey, next);
    if (lastRead.size > KEPT_PAGES) lastRead.delete(lastRead.keys().next().value!);
    setView(next);
  };
  return {
    view: view as StatusView,
    toggleFold: (key: string) => change({ ...view, folded: toggled(view.folded, key) }),
    toggleFinished: (key: string) => change({ ...view, opened: toggled(view.opened, key) }),
    /** The same state again shows all. */
    toggleOnly: (only: StatusState) => change({ ...view, only: view.only === only ? null : only }),
    limitOf: (key: string) => view.limits[key] ?? PAGE_SIZE,
    showMore: (key: string) =>
      change({
        ...view,
        limits: { ...view.limits, [key]: (view.limits[key] ?? PAGE_SIZE) + PAGE_SIZE },
      }),
  };
}
export type StatusReading = ReturnType<typeof useStatusReading>;
