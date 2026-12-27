import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { useRightPanelStore } from "../../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { setDrawerOpen } from "./threadDrawer";

it("never opens the drawer with a terminal one of the thread's tabs has", () => {
  const ref = { environmentId: EnvironmentId.make("here"), threadId: ThreadId.make("thread") };
  const drawerIds = () =>
    selectThreadTerminalUiState(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, ref)
      .terminalIds;
  useRightPanelStore.getState().openTerminal(ref, "term-1");

  setDrawerOpen(ref, true);
  expect(drawerIds()).toEqual([expect.stringMatching(/^term-2/)]);
  setDrawerOpen(ref, false);
  setDrawerOpen(ref, true);
  expect(drawerIds()).toHaveLength(1);
});
