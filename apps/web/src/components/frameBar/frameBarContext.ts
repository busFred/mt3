import { createContext, type ReactNode, use } from "react";

import type { useUpdateControl } from "../sidebar/SidebarUpdatePill";
import type { DismissedNotice, NoticeKind } from "./noticeStore";

export type FrameBarPopup = "gear" | "usage" | "bell";

/** What a glance at the bar has to show about an update that runs or did not work. */
interface FrameBarStatus {
  readonly label: string;
  readonly failed: boolean;
  /** Puts off a restart that is about to come. */
  readonly onLater: (() => void) | null;
  /** Opens the bell with its notice, also when that was dismissed. */
  readonly show: () => void;
}

export interface Notice {
  readonly key: string;
  /** What it is about. It stays away while all of them are in a dismissed notice. */
  readonly matters: ReadonlyArray<string>;
  readonly kind: NoticeKind;
  readonly title: string;
  readonly row: ReactNode;
}

export interface FrameBarState {
  readonly windowId: number;
  readonly update: ReturnType<typeof useUpdateControl>;
  readonly notices: ReadonlyArray<Notice>;
  readonly dismissed: ReadonlyArray<{
    readonly notice: DismissedNotice;
    /** Undoes it. Null once the matter is over. */
    readonly restore: (() => void) | null;
  }>;
  readonly dismissAll: () => void;
  /** How many of them the user has not seen. */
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
