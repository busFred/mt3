import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  SessionUpdateError,
  type SessionUpdateId,
  type SessionUpdateOpenResult,
} from "@t3tools/contracts/sessionUpdates";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";

import { getDocumentActivity, subscribeDocumentActivity } from "~/lib/documentActivity";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { updatePageSurfaceId } from "~/pageColumn.logic";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentConnectedWithConfig } from "~/state/environments";
import { sessionUpdateEnvironment, sessionUpdateListsAtom } from "~/state/sessionUpdates";
import { useAtomCommand } from "~/state/use-atom-command";
import { marksSinceOf, needsOpening } from "./openedPage.logic";

const KEPT_PAGES = 20;

/** What a page's tab showed last, for when it is in front again: only the front tab is mounted. */
const lastShown = new Map<string, { page: SessionUpdateOpenResult; scrollTop: number }>();

function remember(key: string, shown: { page: SessionUpdateOpenResult; scrollTop: number }) {
  lastShown.delete(key);
  lastShown.set(key, shown);
  if (lastShown.size > KEPT_PAGES) lastShown.delete(lastShown.keys().next().value!);
}

const isUpdateError = Schema.is(SessionUpdateError);

/** The page of a tab, read again whenever an agent changes it while it is on screen. */
export function useOpenedUpdatePage(
  threadRef: ScopedThreadRef,
  pageId: SessionUpdateId,
  visible: boolean,
) {
  const { environmentId, threadId } = threadRef;
  const m = useMessages();
  const view = useOwnerWindow();
  const key = `${scopedThreadKey(threadRef)}:${pageId}`;
  const inSight = useSyncExternalStore(
    (listener) => subscribeDocumentActivity(listener, view),
    () => getDocumentActivity(view).visible,
  );
  const connected = useEnvironmentConnectedWithConfig(environmentId);
  const lists = useAtomValue(sessionUpdateListsAtom(environmentId));
  const row = lists?.get(threadId)?.find(({ id }) => id === pageId) ?? null;
  const shown = visible && inSight && connected && row !== null;
  const open = useAtomCommand(sessionUpdateEnvironment.open, { reportFailure: false });
  const [page, setPage] = useState(() => lastShown.get(key)?.page ?? null);
  const [failure, setFailure] = useState<{ message: string; isMissing: boolean } | null>(null);
  // What was new when the owner came to the page: their marks stay while they are on it.
  const [marksSince, setMarksSince] = useState<number | null>(null);
  const opening = needsOpening({ page, row, marksSince });
  if (!shown && marksSince !== null) setMarksSince(null);
  if (!shown && failure !== null) setFailure(null);
  if (shown && marksSince === null && page !== null && !opening) setMarksSince(marksSinceOf(page));

  const busy = useRef(false);
  const request = useEffectEvent(() =>
    open({
      environmentId,
      input: { threadId, id: pageId, ...(marksSince === null ? {} : { marksSince }) },
    }),
  );
  const answered = useEffectEvent((result: Awaited<ReturnType<typeof open>>, before: number) => {
    if (result._tag === "Success") {
      const next = result.value;
      if (next.revision < before) return;
      remember(key, { page: next, scrollTop: lastShown.get(key)?.scrollTop ?? 0 });
      setPage(next);
      setMarksSince(marksSinceOf(next));
      // A page opened by a link is without its name until now.
      useRightPanelStore
        .getState()
        .updateUpdatePage(threadRef, updatePageSurfaceId(pageId), { name: next.name });
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    setFailure({
      message: atomCommandFailureMessage(result, m),
      isMissing: isUpdateError(error) && error.reason === "missing",
    });
  });
  const reads = shown && opening && failure === null;
  const shownRevision = page?.revision ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening tells the server that the owner sees the page, so it waits until the page is on screen; every answer looks for the next change
  useEffect(() => {
    if (!reads || busy.current) return;
    busy.current = true;
    void request().then((result) => {
      busy.current = false;
      answered(result, shownRevision);
    });
  }, [reads, shownRevision]);

  return {
    row,
    page,
    connected,
    /** Whether the machine has told which pages it keeps; without the page it is gone. */
    isListed: lists !== null,
    failure,
    retry: () => setFailure(null),
    /** Where the owner left the page. */
    readScrollTop: () => lastShown.get(key)?.scrollTop ?? 0,
    saveScrollTop: (scrollTop: number) => {
      const last = lastShown.get(key);
      if (last) last.scrollTop = scrollTop;
    },
  };
}
