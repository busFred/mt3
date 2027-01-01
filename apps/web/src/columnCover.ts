import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

/**
 * The chats without room for what stands beside them, by window, as the mounted chats measure it.
 * Which of the two such a chat shows is `isBehind` of its column.
 */
export const useColumnCoverStore = create<{ readonly covered: ReadonlySet<string> }>()(() => ({
  covered: new Set(),
}));

const coverKey = (windowId: number, threadRef: ScopedThreadRef) =>
  `${windowId} ${scopedThreadKey(threadRef)}`;

/** Notes that a chat is covered, until the returned function runs. */
export function markColumnCover(windowId: number, threadRef: ScopedThreadRef): () => void {
  const key = coverKey(windowId, threadRef);
  useColumnCoverStore.setState(({ covered }) => ({ covered: new Set([...covered, key]) }));
  return () =>
    useColumnCoverStore.setState(({ covered }) => ({
      covered: new Set([...covered].filter((other) => other !== key)),
    }));
}

export const isColumnCover = (windowId: number, threadRef: ScopedThreadRef): boolean =>
  useColumnCoverStore.getState().covered.has(coverKey(windowId, threadRef));
