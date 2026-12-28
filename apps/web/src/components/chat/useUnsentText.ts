import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import type { ComposerHandleRef } from "../../composerHandleContext";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { toastManager } from "../ui/toast";
import type { restoreMessageToDraft } from "./chatViewSend";
import { pendingDraftWork } from "./pendingDraftWork";
import { hasPendingKeys } from "./pendingKeys";
import { countPreparingComposerImages } from "./preparingComposerImages";
import { unsentServer } from "./unsentServer";
import { type OtherUnsent, startUnsentSync } from "./unsentSync";

const isUnfinished = (key: string) =>
  hasPendingKeys(key) || pendingDraftWork.has(key) || countPreparingComposerImages(key) > 0;

/**
 * The shown session's message box on all of the person's computers. A box with text of its own is
 * never replaced: `other` is then the text that waits.
 */
export function useUnsentText(input: {
  /** The session's server keeps unsent text and answers, and this person may operate it. */
  readonly isOn: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isBoxTaken: boolean;
  readonly composerRef: ComposerHandleRef;
  readonly promptRef: { current: string };
  readonly createAssetUrl: Parameters<typeof restoreMessageToDraft>[0]["createAssetUrl"];
  /** Null keeps no time to send it at. */
  readonly saveDraft: (sendAt: null) => Promise<boolean>;
}) {
  const gt = useGT();
  const { environmentId, threadId, isOn, isBoxTaken, composerRef, promptRef, saveDraft } = input;
  const key = composerTargetKey(scopeThreadRef(environmentId, threadId));
  const syncRef = useRef<ReturnType<typeof startUnsentSync>>(null);
  const [offered, setOffered] = useState<{
    readonly key: string;
    readonly other: OtherUnsent;
  } | null>(null);
  const isBoxEmpty = () =>
    !isUnfinished(key) &&
    !composerDraftHasUserContent(
      useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(environmentId, threadId)),
    );
  const readIsBoxTaken = useStableCallback(() => isBoxTaken);
  const createAssetUrl = useStableCallback(input.createAssetUrl);
  const onBoxReplaced = useStableCallback((boxKey: string) => {
    if (composerRef.current?.getAttachmentTargetKey() !== boxKey) return;
    const prompt =
      useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(environmentId, threadId))
        ?.prompt ?? "";
    promptRef.current = prompt;
    composerRef.current.resetCursorState({ prompt, cursor: prompt.length });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the box in step with the server while its session is shown
  useEffect(() => {
    if (!isOn) return;
    const draftTarget = scopeThreadRef(environmentId, threadId);
    const boxKey = composerTargetKey(draftTarget);
    const target = { environmentId, threadId, draftTarget };
    const started = startUnsentSync(target, {
      server: unsentServer(target, createAssetUrl),
      isUnfinished: () => isUnfinished(boxKey),
      isBoxTaken: readIsBoxTaken,
      hasUnsavedWords: () =>
        composerRef.current?.getAttachmentTargetKey() === boxKey &&
        composerRef.current.hasUnsavedWords(),
      onBoxReplaced: () => onBoxReplaced(boxKey),
      onOffer: (other) => setOffered(other && { key: boxKey, other }),
    });
    syncRef.current = started;
    return () => {
      syncRef.current = null;
      started.stop();
    };
  }, [isOn, environmentId, threadId, readIsBoxTaken, onBoxReplaced, createAssetUrl, composerRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a text that waited for an answered question goes into the box
  useEffect(() => {
    if (!isBoxTaken) void syncRef.current?.sync();
  }, [isBoxTaken]);

  const showNotFetched = () =>
    toastManager.add({
      type: "warning",
      title: gt`The other text could not be fetched. Try again.`,
    });

  return {
    other: offered?.key === key ? offered.other : null,
    useBoth: async () => {
      if ((await syncRef.current?.useBoth()) === false) showNotFetched();
    },
    /** Keeps this box's text as a draft of the session, then shows the other computer's. */
    useOther: async () => {
      if (!isBoxEmpty() && !(await saveDraft(null))) return;
      if ((await syncRef.current?.sync()) === false) showNotFetched();
    },
    keepMine: () => void syncRef.current?.keepMine(),
  };
}
