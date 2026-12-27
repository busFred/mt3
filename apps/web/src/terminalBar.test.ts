import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it } from "vite-plus/test";

import { chatTerminalBar, moveDrawersToBars, moveTerminalToBar } from "./chatPaneActions";
import {
  EMPTY_CHAT_PANE_LAYOUT,
  openChatTab,
  openPaneWindow,
  openWorkspaceWindows,
  paneWindowBar,
} from "./chatPaneLayout.logic";
import { updatePaneLayouts, useChatPaneStore } from "./chatPaneStore";
import { useRightPanelStore } from "./rightPanelStore";
import { terminalBarRef } from "./terminalBar";
import {
  placesOfOwner,
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "./terminalUiStateStore";

const chat = (name: string) => ({
  environmentId: EnvironmentId.make("here"),
  threadId: ThreadId.make(name),
});
const tab = (name: string) => ({ kind: "server", threadRef: chat(name) }) as const;
const MAIN = terminalBarRef("main");

const drawer = (ref: ReturnType<typeof chat>) =>
  selectThreadTerminalUiState(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, ref);
const terminalsOf = (name: string) =>
  placesOfOwner(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, chat(name)).map(
    ({ drawerRef, terminalId }) => `${terminalId} in ${drawerRef.threadId}`,
  );

/** Chats "a" and "b" as tabs of the main window with "b" in front, "c" in one dragged out of it. */
function openWindows() {
  const main = [tab("a"), tab("c"), tab("b")].reduce(
    (layout, target) => openChatTab(layout, target, "pinned"),
    EMPTY_CHAT_PANE_LAYOUT,
  );
  useChatPaneStore.setState({ layout: main, windows: [] });
  updatePaneLayouts((layouts) => openPaneWindow(layouts, tab("c"), null));
  const layouts = useChatPaneStore.getState();
  return terminalBarRef(paneWindowBar(layouts, layouts.windows[0]!.id));
}

afterEach(() => {
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] });
  useTerminalUiStateStore.setState(useTerminalUiStateStore.getInitialState());
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
});

it("moves the terminals below open chats to their windows' bars once, and keeps the others", () => {
  const { ensureTerminal, setTerminalHeight, setTerminalOpen } = useTerminalUiStateStore.getState();
  for (const name of ["a", "b", "c", "closed"]) {
    ensureTerminal(chat(name), "term-1");
    setTerminalOpen(chat(name), name === "a");
  }
  setTerminalHeight(chat("a"), 333);
  const dragged = openWindows();

  moveDrawersToBars();
  // Both are named "term-1" by their chat, and stay two.
  expect(drawer(MAIN).terminalIds).toHaveLength(2);
  expect(drawer(MAIN)).toMatchObject({ terminalOpen: true, terminalHeight: 333 });
  expect(["a", "b", "c", "closed"].map(terminalsOf)).toEqual([
    ["term-1 in main"],
    ["term-1 in main"],
    [`term-1 in ${dragged.threadId}`],
    ["term-1 in closed"],
  ]);
  const moved = useTerminalUiStateStore.getState().terminalUiStateByThreadKey;
  moveDrawersToBars();
  expect(useTerminalUiStateStore.getState().terminalUiStateByThreadKey).toBe(moved);

  // Ended by its server, only the one of that chat goes.
  const { reconcileOwnedTerminals } = useTerminalUiStateStore.getState();
  reconcileOwnedTerminals(chat("a"), ["term-1"], "first", MAIN);
  reconcileOwnedTerminals(chat("a"), [], "first", MAIN);
  expect(terminalsOf("a")).toEqual([]);
  expect(terminalsOf("b")).toEqual(["term-1 in main"]);
});

it("puts a terminal in the bar of the window that shows its chat, or in the one it is dropped on", () => {
  const dragged = openWindows();
  expect(["a", "c", "closed"].map((name) => chatTerminalBar(chat(name)))).toEqual([
    MAIN,
    dragged,
    null,
  ]);

  const terminal = {
    kind: "tool",
    threadRef: chat("c"),
    surfaceId: "terminal:term-1",
  } as const;
  const { openTerminal } = useRightPanelStore.getState();
  openTerminal(chat("c"), "term-1");
  moveTerminalToBar(terminal);
  expect(terminalsOf("c")).toEqual([`term-1 in ${dragged.threadId}`]);
  // The window named takes it, whatever that one shows.
  moveTerminalToBar(terminal, 0);
  expect(terminalsOf("c")).toEqual(["term-1 in main"]);

  // A chat that only another workspace has open keeps its terminals with it there.
  updatePaneLayouts((layouts) => openWorkspaceWindows(layouts, "w"));
  const { id } = useChatPaneStore.getState().windows.at(-1)!;
  updatePaneLayouts((layouts) => openPaneWindow(layouts, tab("elsewhere"), null, id));
  expect(chatTerminalBar(chat("elsewhere"))).toEqual(
    terminalBarRef(paneWindowBar(useChatPaneStore.getState(), id + 1)),
  );

  // A window that closes leaves its terminals to the main one.
  moveTerminalToBar(terminal);
  updatePaneLayouts((layouts) => ({ ...layouts, windows: [] }));
  expect(terminalsOf("c")).toEqual(["term-1 in main"]);
});
