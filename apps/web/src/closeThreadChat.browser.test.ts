import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { closeThreadChat } from "./chatPaneActions";
import {
  closeWorkspaceWindows,
  EMPTY_CHAT_PANE_LAYOUT,
  openChatTab,
  openWorkspaceWindows,
  paneTabWindows,
  readChatPages,
  setChatPages,
  setWindowPaneLayout,
  windowPaneLayout,
} from "./chatPaneLayout.logic";
import { updatePaneLayouts, useChatPaneStore } from "./chatPaneStore";
import { openColumnPage } from "./pageColumn.logic";

const chat = (name: string) => ({
  environmentId: EnvironmentId.make("here"),
  threadId: ThreadId.make(name),
});
const tab = (name: string) => ({ kind: "server", threadRef: chat(name) }) as const;
const router = { navigate: async () => {} } as unknown as AnyRouter;

const open = (workspaceId: string) =>
  updatePaneLayouts((layouts) => openWorkspaceWindows(layouts, workspaceId));

it("puts a done session's tab back in every window it was closed in", async () => {
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] });
  open("w");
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
  const pages = openColumnPage(null, { sideChat: ThreadId.make("side") });
  updatePaneLayouts((layouts) => setChatPages(layouts, 0, chat("done"), pages));
  const windowsOf = (name: string) => paneTabWindows(useChatPaneStore.getState(), tab(name));
  expect(windowsOf("done")).toEqual([0, workspace]);

  const reopen = await closeThreadChat(router, chat("done"));
  expect(windowsOf("done")).toEqual([]);
  await reopen?.();
  expect(windowsOf("done")).toEqual([0, workspace]);
  expect(windowsOf("other")).toEqual([0, workspace]);
  expect(readChatPages(useChatPaneStore.getState(), 0, chat("done"))).toEqual(pages);
});

it("does not put a done session's tab into a workspace that got the closed one's window id", async () => {
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] });
  open("first");
  const first = useChatPaneStore.getState().windows[0]!.id;
  updatePaneLayouts((layouts) =>
    setWindowPaneLayout(
      layouts,
      first,
      openChatTab(windowPaneLayout(layouts, first), tab("done"), "pinned"),
    ),
  );
  const reopen = await closeThreadChat(router, chat("done"));
  updatePaneLayouts((layouts) => closeWorkspaceWindows(layouts, "first"));
  open("second");
  expect(useChatPaneStore.getState().windows.map(({ id }) => id)).toEqual([first]);

  await reopen?.();
  expect(paneTabWindows(useChatPaneStore.getState(), tab("done"))).toEqual([0]);
});
