import type { RunId } from "@t3tools/contracts/baseSchemas";
import { msg, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { toastManager } from "../ui/toast";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

interface HistoryControls {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly gaps?: ReadonlyArray<unknown> | undefined;
  readonly onLoadEarlier: (throughEntryId?: string, runId?: RunId | null) => void;
}

const showsEntry = (row: MessagesTimelineRow, entryId: string) =>
  row.id === entryId ||
  (row.kind === "message" && row.message.id === entryId) ||
  (row.kind === "work" && row.groupedEntries.some((entry) => entry.id === entryId));

/** Goes to a message or an item of this chat, and loads the history up to it when it is not here. */
export function useTimelineJump(input: {
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly historyControls: HistoryControls | undefined;
  /** Opens what the entry is folded in, and says whether there was anything to open. */
  readonly unfold: (entryId: string) => boolean;
  readonly onReach: (rowIndex: number) => void;
}) {
  const m = useMessages();
  const [target, setTarget] = useState<{
    readonly entryId: string;
    readonly runId: RunId | null | undefined;
  } | null>(null);
  const requestedRef = useRef<{ target: typeof target; firstRowId: string | undefined } | null>(
    null,
  );
  const unfoldedRef = useRef<typeof target>(null);
  // The target whose jump ended, here or without a result.
  const endedRef = useRef<typeof target>(null);
  const reach = useEffectEvent(input.onReach);
  const unfold = useEffectEvent(input.unfold);
  const { rows, historyControls } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list once the target's row is there, and asks for older pages until then
  useEffect(() => {
    if (target === null || endedRef.current === target) return;
    const index = rows.findIndex((row) => showsEntry(row, target.entryId));
    if (index >= 0) {
      endedRef.current = target;
      reach(index);
      return;
    }
    if (unfoldedRef.current !== target && unfold(target.entryId)) {
      unfoldedRef.current = target;
      return;
    }
    if (historyControls?.loading) return;
    const firstRowId = rows[0]?.id;
    const asked = requestedRef.current;
    const moreToLoad =
      historyControls !== undefined &&
      historyControls.error === null &&
      (historyControls.hasMoreHistory || (historyControls.gaps?.length ?? 0) > 0) &&
      // A page that brought nothing new would bring nothing the next time either.
      !(asked?.target === target && asked.firstRowId === firstRowId);
    if (!moreToLoad) {
      endedRef.current = target;
      toastManager.add({
        type: "warning",
        title: m(msg("This part of the chat could not be loaded")),
      });
      return;
    }
    requestedRef.current = { target, firstRowId };
    historyControls.onLoadEarlier(target.entryId, target.runId ?? undefined);
  }, [target, rows, historyControls, m]);
  return useStableCallback((entryId: string, runId?: RunId | null) =>
    setTarget({ entryId, runId }),
  );
}
