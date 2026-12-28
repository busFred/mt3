import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { type ReactNode, useEffect, useLayoutEffect } from "react";

import { APP_BASE_NAME } from "../../branding";
import {
  bringTerminalsHere,
  chatTerminalBar,
  moveDrawersToBars,
  openChats,
  setTerminalBarOpen,
  toggleTerminalBar,
} from "../../chatPaneActions";
import { closedBarWorkspace, findBarWindow, MAIN_PANE_WINDOW } from "../../chatPaneLayout.logic";
import { useChatPaneStore } from "../../chatPaneStore";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { shortcutLabelForCommand } from "../../keybindings";
import { cycleThreadTerminal } from "../../lib/cycleThreadTerminal";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { confirmTerminalClose } from "../../lib/terminalCloseConfirm";
import {
  focusActiveDrawerTerminal,
  focusTerminal,
  getTerminalFocusOwner,
} from "../../lib/terminalFocus";
import { cn } from "../../lib/utils";
import { requestWorkspaceContentFocus } from "../../lib/workspaceFocus";
import { isMachineTerminals } from "../../machineTerminals";
import { usePanelAnimationSettings, usePanelPresence } from "../../panelAnimations";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { type CommandHandler, registerCommands } from "../../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useTerminalDrawerSessions } from "../../state/terminalSessions";
import { TerminalBarContext, terminalBarName } from "../../terminalBar";
import {
  drawerTerminalOf,
  placesOfOwner,
  useTerminalUiStateStore,
} from "../../terminalUiStateStore";
import { paneWindowView } from "../../threadPopoutStore";
import { useWorkspace } from "../../workspaces/data";
import { ThreadTerminalDrawer } from "../PersistentThreadTerminals";
import { useAddTerminalContext, useToolThread } from "../toolTab/ToolTabView";
import { Button } from "../ui/button";
import { useThreadGone } from "../useThreadGone";
import {
  type DrawerTerminalView,
  splitDrawerTerminal,
  startDefaultTerminal,
  useDrawerTerminals,
} from "./drawerTerminals";
import { NO_CHAT } from "./TerminalMachineMenu";
import { useTerminalBar } from "./useTerminalBar";
import { useThreadTerminalActions } from "./useThreadTerminalActions";

/** A window's groups, or the page it shows instead, over the window's one terminal bar. */
export function TerminalBarColumn({
  windowId,
  children,
}: {
  readonly windowId: number;
  readonly children: ReactNode;
}) {
  const bar = useTerminalBar(windowId);
  return (
    <div
      data-terminal-bar-column={windowId}
      className="flex min-h-0 min-w-0 flex-1 flex-col [&>[data-slot=sidebar-inset]]:h-auto"
    >
      <TerminalBarContext value={bar.barRef}>{children}</TerminalBarContext>
      <WindowTerminalBar windowId={windowId} bar={bar} />
      {windowId === MAIN_PANE_WINDOW ? <TerminalBarKeeper /> : null}
    </div>
  );
}

function WindowTerminalBar({
  windowId,
  bar: { barRef, chatRef, state, groups, canStart },
}: {
  readonly windowId: number;
  readonly bar: ReturnType<typeof useTerminalBar>;
}) {
  const view = useOwnerWindow();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { active: animated, durationMs } = usePanelAnimationSettings();
  const visible = state.terminalOpen;
  const { present } = usePanelPresence(
    visible,
    true,
    animated,
    scopedThreadKey(barRef),
    durationMs,
  );
  const folded = state.terminalFolded === true;
  const terminals = useDrawerTerminals(barRef, state);
  const { canAdd, addTerminalContext } = useAddTerminalContext(chatRef ?? NO_CHAT);
  const onAddTerminalContext = useStableCallback(addTerminalContext);
  const { closeTerminalSession } = useThreadTerminalActions(null);
  const store = useTerminalUiStateStore.getState;

  const closeTerminal = useStableCallback((id: string) => {
    const { threadRef, terminalId } = drawerTerminalOf(state, barRef, id);
    closeTerminalSession(terminalId, threadRef);
    const { activeElement, body } = view.document;
    // One that ends by itself leaves the keyboard where the user types.
    const hadFocus =
      getTerminalFocusOwner(view.document) === "drawer" ||
      activeElement === null ||
      activeElement === body;
    store().closeTerminal(barRef, id);
    if (!hadFocus) return;
    if (state.terminalIds.length > 1) focusActiveDrawerTerminal(barRef);
    else setTerminalBarOpen(windowId, false);
  });
  const requestClose = (id: string, terminal: DrawerTerminalView | undefined) => {
    if (!terminal || !(terminal.canOperate || isMachineTerminals(terminal.threadRef))) return;
    void confirmTerminalClose([terminal.label], view).then((confirmed) => {
      if (confirmed) closeTerminal(id);
    });
  };
  const setFolded = (next: boolean) => {
    store().setTerminalFolded(barRef, next);
    if (next) requestWorkspaceContentFocus(view.document);
    else focusActiveDrawerTerminal(barRef);
  };
  const startNew = useStableCallback(() => startDefaultTerminal(barRef, chatRef));
  const split = useStableCallback((direction: "horizontal" | "vertical") => {
    if (state.terminalIds.length === 0) startNew();
    else splitDrawerTerminal(barRef, direction);
  });

  const inBar =
    (run: () => unknown): CommandHandler =>
    (event) => {
      // The keys of a terminal tab are its own.
      if (getTerminalFocusOwner(view.document) === "right-panel") return false;
      if (run() === false) return false;
      event.preventDefault();
      event.stopPropagation();
    };
  const once = (run: () => void) => (event: KeyboardEvent) =>
    inBar(() => {
      if (!event.repeat) run();
    })(event);
  const cycle = (direction: "previous" | "next") =>
    inBar(
      () =>
        getTerminalFocusOwner(view.document) === "drawer" &&
        cycleThreadTerminal(barRef, "drawer", direction),
    );
  const handleKey = useStableCallback((command: BarCommand, event: KeyboardEvent) => {
    switch (command) {
      case "terminal.toggle":
        if (!canStart && state.terminalIds.length === 0) return false;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) toggleTerminalBar(windowId);
        return;
      case "terminal.new":
        return once(startNew)(event);
      case "terminal.split":
        return once(() => split("horizontal"))(event);
      case "terminal.splitVertical":
        return once(() => split("vertical"))(event);
      case "terminal.previous":
        return cycle("previous")(event);
      case "terminal.next":
        return cycle("next")(event);
      case "terminal.close":
        if (getTerminalFocusOwner(view.document) !== "drawer") return false;
        return once(() =>
          requestClose(state.activeTerminalId, terminals.get(state.activeTerminalId)),
        )(event);
    }
  });
  const readContext = useStableCallback(() => ({
    terminalOpen: state.terminalOpen,
    vscodeLayout: true,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the window's bar owns its terminal keys, whatever tab is in front
  useEffect(
    () =>
      registerCommands(
        Object.fromEntries(
          BAR_COMMANDS.map((command) => [
            command,
            (event: KeyboardEvent) => handleKey(command, event),
          ]),
        ),
        { capture: true, view, context: readContext },
      ),
    [handleKey, readContext, view],
  );

  if (!present) return null;
  const shortcutOf = (command: BarCommand) =>
    shortcutLabelForCommand(keybindings, command, {
      context: { terminalFocus: true, terminalOpen: true },
    }) ?? undefined;
  return (
    <ThreadTerminalDrawer.Ready>
      {visible && !folded && chatRef ? (
        <TerminalsElsewhere windowId={windowId} barRef={barRef} chatRef={chatRef} />
      ) : null}
      <div
        data-window-terminal-bar=""
        inert={!visible}
        className={cn(
          "grid shrink-0 overflow-clip",
          // Lets the grip on the line stand out above it.
          visible ? "grid-rows-[1fr] [overflow-clip-margin:8px]" : "grid-rows-[0fr]",
          "[[data-panel-animations=true]_&]:transition-[grid-template-rows] [[data-panel-animations=true]_&]:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:ease-out",
          visible && "[[data-panel-animations=true]_&]:starting:grid-rows-[0fr]!",
        )}
      >
        <div
          className={cn("min-h-0 min-w-0 overflow-clip", visible && "[overflow-clip-margin:8px]")}
        >
          <ThreadTerminalDrawer
            threadRef={barRef}
            threadId={barRef.threadId}
            cwd=""
            visible={visible}
            folded={folded}
            onFoldedChange={setFolded}
            isRunning={[...terminals.values()].some(({ isRunning }) => isRunning)}
            height={state.terminalHeight}
            terminalIds={state.terminalIds}
            activeTerminalId={state.activeTerminalId}
            terminalGroups={state.terminalGroups}
            activeTerminalGroupId={state.activeTerminalGroupId}
            onSplitTerminal={() => split("horizontal")}
            onSplitTerminalVertical={() => split("vertical")}
            onNewTerminal={startNew}
            onHideTerminal={() => setTerminalBarOpen(windowId, false)}
            toggleShortcutLabel={shortcutOf("terminal.toggle")}
            splitShortcutLabel={shortcutOf("terminal.split")}
            splitVerticalShortcutLabel={shortcutOf("terminal.splitVertical")}
            newShortcutLabel={shortcutOf("terminal.new")}
            closeShortcutLabel={shortcutOf("terminal.close")}
            keybindings={keybindings}
            onActiveTerminalChange={(id) => {
              store().setActiveTerminal(barRef, id);
              store().setTerminalFolded(barRef, false);
              focusTerminal(barRef, id);
            }}
            onCloseTerminal={closeTerminal}
            onHeightChange={(height) => store().setTerminalHeight(barRef, height)}
            onAddTerminalContext={chatRef && canAdd ? onAddTerminalContext : undefined}
            terminalLabelsById={new Map([...terminals].map(([id, { label }]) => [id, label]))}
            terminals={terminals}
            bar={{ chatRef, canStart, groups }}
          />
        </div>
      </div>
    </ThreadTerminalDrawer.Ready>
  );
}

const BAR_COMMANDS = [
  "terminal.toggle",
  "terminal.new",
  "terminal.split",
  "terminal.splitVertical",
  "terminal.previous",
  "terminal.next",
  "terminal.close",
] as const;
type BarCommand = (typeof BAR_COMMANDS)[number];

/** Offers the terminals the chat in front has in another window's bar: one shell shows in one. */
function TerminalsElsewhere({
  windowId,
  barRef,
  chatRef,
}: {
  readonly windowId: number;
  readonly barRef: ScopedThreadRef;
  readonly chatRef: ScopedThreadRef;
}) {
  const gt = useGT();
  const otherBar = useTerminalUiStateStore((state) => {
    const other = placesOfOwner(state.terminalUiStateByThreadKey, chatRef).find(
      ({ drawerRef }) =>
        terminalBarName(drawerRef) !== null &&
        scopedThreadKey(drawerRef) !== scopedThreadKey(barRef),
    );
    return other ? terminalBarName(other.drawerRef) : null;
  });
  const otherWindow = useChatPaneStore((state) =>
    otherBar === null ? undefined : findBarWindow(state, otherBar),
  );
  const closed = useWorkspace(
    useChatPaneStore((state) => (otherBar === null ? null : closedBarWorkspace(state, otherBar))),
  );
  if (otherBar === null) return null;
  const place = otherWindow
    ? paneWindowView(otherWindow)?.document.title.replace(` – ${APP_BASE_NAME}`, "")
    : closed?.name;
  return (
    <div
      data-terminals-elsewhere=""
      className="flex shrink-0 items-center gap-2 border-t border-border bg-background px-3 py-1.5 text-sm text-muted-foreground"
    >
      <span className="min-w-0 flex-1 truncate">
        {place
          ? gt`This chat has a terminal in ${{ window: place }}.`
          : gt`This chat has a terminal in the main window.`}
      </span>
      <Button
        size="xs"
        variant="outline"
        onClick={() => void bringTerminalsHere(chatRef, windowId)}
      >
        <T>Show here</T>
      </Button>
    </div>
  );
}

/** Keeps the bars of all windows in step with their chats and with what the servers still run. */
function TerminalBarKeeper() {
  const layouts = useChatPaneStore();
  const openKeys = useComposerDraftStore(() =>
    openChats(layouts).map(scopedThreadKey).join("\n"),
  ).split("\n");
  const ownerKeys = useTerminalUiStateStore((state) => {
    const keys = Object.entries(state.terminalUiStateByThreadKey).flatMap(([key, bar]) => {
      const barRef = bar.owners ? parseScopedThreadKey(key) : null;
      return barRef && terminalBarName(barRef) !== null
        ? bar.terminalIds.map((id) => scopedThreadKey(drawerTerminalOf(bar, barRef, id).threadRef))
        : [];
    });
    return [...new Set(keys)].toSorted().join("\n");
  }).split("\n");
  const waiting = useTerminalUiStateStore((state) =>
    openKeys.some((key) => (state.terminalUiStateByThreadKey[key]?.terminalIds.length ?? 0) > 0),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the terminals of a chat that opens to its window's bar before the servers' lists are read into it
  useLayoutEffect(() => {
    if (waiting) moveDrawersToBars();
  }, [waiting]);
  return [...new Set([...openKeys, ...ownerKeys])].flatMap((key) => {
    const threadRef = parseScopedThreadKey(key);
    if (!threadRef) return [];
    return isMachineTerminals(threadRef) ? (
      <OwnerTerminals key={key} threadRef={threadRef} />
    ) : (
      <ChatTerminals key={key} threadRef={threadRef} isInBar={ownerKeys.includes(key)} />
    );
  });
}

function ChatTerminals({
  threadRef,
  isInBar,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly isInBar: boolean;
}) {
  return (
    <>
      <OwnerTerminals threadRef={threadRef} />
      {isInBar ? <ChatInBar threadRef={threadRef} /> : null}
    </>
  );
}

/** Keeps a chat with a terminal in a bar at hand, as its folder starts the shell again. */
function ChatInBar({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  useToolThread(threadRef);
  const { missing } = useThreadGone(threadRef, true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the terminals of a thread the server no longer has
  useEffect(() => {
    if (missing) useTerminalUiStateStore.getState().clearTerminalUiState(threadRef);
  }, [missing, threadRef]);
  return null;
}

/** Puts the terminals that agents and other apps start for a chat in its bar, and drops ended ones. */
function OwnerTerminals({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const metadata = useTerminalDrawerSessions(threadRef.environmentId, threadRef.threadId);
  const { surfaces } = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds the server's terminal list into the terminal UI store, which owns how the bars follow it
  useEffect(() => {
    if (!metadata) return;
    const inTabs = new Set(
      surfaces.flatMap((surface) => (surface.kind === "terminal" ? surface.terminalIds : [])),
    );
    useTerminalUiStateStore.getState().reconcileOwnedTerminals(
      threadRef,
      metadata.sessions
        .map(({ target }) => target.terminalId)
        .filter((terminalId) => !inTabs.has(terminalId)),
      metadata.snapshotId,
      isMachineTerminals(threadRef) ? null : chatTerminalBar(threadRef),
    );
  }, [metadata, surfaces, threadRef]);
  return null;
}
