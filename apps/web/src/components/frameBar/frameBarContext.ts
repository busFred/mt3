import { createContext, type ReactNode, use } from "react";

import type { useUpdateControl } from "../sidebar/SidebarUpdatePill";

export type FrameBarPopup = "gear" | "usage" | "bell";

/** What a glance at the bar has to show about an update that runs or did not work. */
interface FrameBarStatus {
  readonly label: string;
  readonly failed: boolean;
  /** Puts off a restart that is about to come. */
  readonly onLater: (() => void) | null;
}

export interface FrameBarState {
  readonly windowId: number;
  readonly update: ReturnType<typeof useUpdateControl>;
  readonly notices: ReadonlyArray<{ readonly key: string; readonly row: ReactNode }>;
  /** How many of them are new. A failure stays new until it is dealt with. */
  readonly fresh: number;
  readonly status: FrameBarStatus | null;
  /** One at a time, and the handle's bar stays while one is open. */
  readonly popup: FrameBarPopup | null;
  readonly setPopup: (popup: FrameBarPopup, open: boolean) => void;
}

export const FrameBarContext = createContext<FrameBarState | null>(null);

export function useFrameBar(): FrameBarState {
  const state = use(FrameBarContext);
  if (state === null) throw new Error("useFrameBar must be used within a FrameBarProvider.");
  return state;
}
