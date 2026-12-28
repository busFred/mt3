import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ThreadPopoutBounds } from "@t3tools/contracts/ipc";
import { type M, msg } from "gt-react";
import { toastManager } from "./components/ui/toast";
import { readLocalStorageValue, writeLocalStorageValue } from "./hooks/useLocalStorage";
import { useQuestionPlaces, useQuestionWindows } from "./questionAttachments";
import {
  closePopout,
  openQuestionPopout,
  threadPopoutsSupported,
  type ThreadPopout,
  useThreadPopoutStore,
} from "./threadPopoutStore";

/** Where the user last had a question's own window, which can be another screen. */
const BOUNDS_KEY = "t3code:question-own-window:v1";

export const questionPopoutsSupported = threadPopoutsSupported;

export const isQuestionPoppedOut = (questionKey: string) =>
  useThreadPopoutStore
    .getState()
    .popouts.some((popout) => popout.panes === null && popout.questionKey === questionKey);

/** Shows the question in a native window of its own, or raises the one it has. */
export function popOutQuestion(threadRef: ScopedThreadRef, questionKey: string, m: M): void {
  const reportFailure = (error?: unknown) => {
    toastManager.add({
      type: "error",
      title: m(msg("Could not open the window")),
      ...(error instanceof Error ? { description: error.message } : {}),
    });
  };
  void openQuestionPopout(
    threadRef,
    questionKey,
    () => import("./components/threadPopoutChat"),
    readLocalStorageValue(BOUNDS_KEY, {}, ThreadPopoutBounds),
  ).then((opened) => {
    if (!opened) reportFailure();
  }, reportFailure);
}

/**
 * Gives the question to its window. The window closes once the question is answered, folded or
 * shown elsewhere, and a window that closes gives the question back to the card.
 */
export function holdQuestionInPopout(popout: ThreadPopout, questionKey: string): () => void {
  useQuestionWindows.setState({ [questionKey]: popout.window });
  const isHere = () => useQuestionWindows.getState()[questionKey] === popout.window;
  const closeOnceGone = () => {
    if (!isHere() || useQuestionPlaces.getState()[questionKey] !== "open") closePopout(popout);
  };
  const stops = [
    useQuestionWindows.subscribe(closeOnceGone),
    useQuestionPlaces.subscribe(closeOnceGone),
    window.desktopBridge?.onThreadPopoutBounds?.((name, bounds) => {
      if (name === popout.name) writeLocalStorageValue(BOUNDS_KEY, bounds, {}, ThreadPopoutBounds);
    }),
  ];
  closeOnceGone();
  return () => {
    for (const stop of stops) stop?.();
    if (isHere()) useQuestionWindows.setState({ [questionKey]: null });
  };
}
