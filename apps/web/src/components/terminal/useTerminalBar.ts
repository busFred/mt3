import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";

import { chatInFront } from "../../chatPaneActions";
import { paneWindowBar } from "../../chatPaneLayout.logic";
import { useChatPaneStore } from "../../chatPaneStore";
import { useComposerDraftStore } from "../../composerDraftStore";
import { terminalBarRef } from "../../terminalBar";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { useToolThread } from "../toolTab/ToolTabView";
import { NO_CHAT } from "./TerminalMachineMenu";
import { defaultTerminalMachine, useTerminalMachines } from "./terminalMachines";

/** The terminals at the bottom of a window, and the chat in front that a new one starts for. */
export function useTerminalBar(windowId: number) {
  const layouts = useChatPaneStore();
  const barRef = terminalBarRef(paneWindowBar(layouts, windowId));
  // A string, so drafts that change without another chat in front notify no one.
  const chatKey = useComposerDraftStore(() => {
    const front = chatInFront(layouts, windowId);
    return front && scopedThreadKey(front);
  });
  const chatRef = chatKey === null ? null : parseScopedThreadKey(chatKey);
  const state = useTerminalUiStateStore((store) =>
    selectThreadTerminalUiState(store.terminalUiStateByThreadKey, barRef),
  );
  const { project } = useToolThread(chatRef ?? NO_CHAT);
  const machines = useTerminalMachines(
    chatRef && { environmentId: chatRef.environmentId, project },
  );
  return {
    barRef,
    chatRef,
    state,
    groups: layouts,
    canStart: defaultTerminalMachine(machines, chatRef && chatRef.environmentId) !== undefined,
  };
}
