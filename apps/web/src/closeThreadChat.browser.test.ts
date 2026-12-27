import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { closeThreadChat } from "./chatPaneActions";
import {
  EMPTY_CHAT_PANE_LAYOUT,
  openChatTab,
  openWorkspaceWindows,
  paneTabWindows,
  setWindowPaneLayout,
  windowPaneLayout,
} from "./chatPaneLayout.logic";
import { updatePaneLayouts, useChatPaneStore } from "./chatPaneStore";

const chat = (name: string) => ({
  environmentId: EnvironmentId.make("here"),
  threadId: ThreadId.make(name),
});
const tab = (name: string) => ({ kind: "server", threadRef: chat(name) }) as const;
const router = { navigate: async () => {} } as unknown as AnyRouter;

it("puts a done session's tab back in every window it was closed in", async () => {
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] });
  updatePaneLayouts((layouts) => openWorkspaceWindows(layouts, "w"));
  const workspace = useChatPaneStore.getState().windows[0]!.id;
  for (const windowId of [0, workspace])
    for (const name of ["done", "other"])
      updatePaneLayouts((layouts) =>
        setWindowPaneLayout(
          layouts,
          windowId,
          openChatTab(windowPaneLayout(layouts, windowId), tab(name), "pinned"),
        ),
      );
  const windowsOf = (name: string) => paneTabWindows(useChatPaneStore.getState(), tab(name));
  expect(windowsOf("done")).toEqual([0, workspace]);

  const reopen = await closeThreadChat(router, chat("done"));
  expect(windowsOf("done")).toEqual([]);
  await reopen?.();
  expect(windowsOf("done")).toEqual([0, workspace]);
  expect(windowsOf("other")).toEqual([0, workspace]);
});
