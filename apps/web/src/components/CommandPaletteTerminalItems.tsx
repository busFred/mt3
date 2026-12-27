import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { CheckIcon, PanelBottomIcon, TerminalSquareIcon } from "lucide-react";

import { useLayoutMode } from "../hooks/useSettings";
import { focusTerminal } from "../lib/terminalFocus";
import { useRightPanelStore } from "../rightPanelStore";
import { useProject } from "../state/entities";
import {
  isDrawerTerminalShown,
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../terminalUiStateStore";
import { paneWindowInUse, workingWindow } from "../threadPopoutStore";
import { useVscodeLayout } from "../vscodeLayout";
import {
  ADDON_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "./CommandPalette.logic";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import {
  canStartTerminal,
  useTerminalMachines,
  useTerminalStartLabel,
} from "./terminal/terminalMachines";
import { useThreadTerminalActions } from "./terminal/useThreadTerminalActions";

/** "New terminal…": the machines a group's + menu lists, and the window's terminal bar. For the VS Code layout. */
export function useCommandPaletteTerminalItem(
  chat: { readonly threadRef: ScopedThreadRef; readonly projectId: ProjectId } | null,
): CommandPaletteSubmenuItem | null {
  const gt = useGT();
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  const threadRef = chat?.threadRef ?? null;
  const project = useProject(
    chat ? scopeProjectRef(chat.threadRef.environmentId, chat.projectId) : null,
  );
  const machines = useTerminalMachines(
    threadRef && { environmentId: threadRef.environmentId, project },
  );
  const startLabel = useTerminalStartLabel();
  const { launchTerminal } = useThreadTerminalActions(threadRef);
  const barOpen = useTerminalUiStateStore((state) =>
    isDrawerTerminalShown(
      selectThreadTerminalUiState(
        state.terminalUiStateByThreadKey,
        layout?.viewTerminalBar(workingWindow()),
      ),
    ),
  );
  if (!layout || machines.length === 0) return null;

  const openHere = () => {
    const paneId = layout.paneIdInUse();
    if (threadRef === null || paneId === null) return;
    layout.openInPane(paneId, threadRef, () => {
      const launched = launchTerminal({
        place: (terminalId) => useRightPanelStore.getState().openTerminal(threadRef, terminalId),
      });
      if (!launched) return;
      focusTerminal(threadRef, launched.terminalId);
      void launched.result;
    });
  };
  const machineItems = machines.map((machine): CommandPaletteActionItem => {
    const { environmentId, label, kind, cwd } = machine;
    const usable = canStartTerminal(machine);
    return {
      kind: "action",
      value: `terminal:${environmentId}`,
      title: gt`New terminal on ${{ machine: label }}`,
      description: startLabel(machine),
      descriptionBelow: false,
      searchTerms: ["terminal", "shell", label, ...(usable ? [] : [startLabel(machine)])],
      icon: <EnvironmentMachineIcon aria-hidden kind={kind} className={ITEM_ICON_CLASS} />,
      ...(usable ? {} : { disabled: true }),
      run: async () => {
        if (cwd === null) openHere();
        else layout.openMachineTerminal(environmentId, { cwd });
      },
    };
  });
  const barItem: CommandPaletteActionItem = {
    kind: "action",
    value: "terminal:bar",
    title: gt`Terminal bar at the bottom of the window`,
    searchTerms: ["terminal", "drawer", "bottom panel"],
    icon: <PanelBottomIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "terminal.toggle",
    checked: barOpen,
    ...(barOpen
      ? {
          titleTrailingContent: (
            <CheckIcon className="ms-auto size-4 shrink-0 text-muted-foreground/70" />
          ),
        }
      : {}),
    run: async () => layout.setTerminalBarOpen(paneWindowInUse(), !barOpen),
  };
  return {
    kind: "submenu",
    value: "action:terminal",
    title: gt`New terminal…`,
    searchTerms: ["terminal", "shell", "console", "machine", "drawer"],
    icon: <TerminalSquareIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <TerminalSquareIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: "terminals",
        label: gt`New terminal`,
        items: [...machineItems, barItem],
      },
    ],
  };
}
