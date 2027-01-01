import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { useToolThread } from "../toolTab/ToolTabView";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
} from "../ui/menu";
import { startTerminalOn } from "./drawerTerminals";
import {
  canStartTerminal,
  type TerminalMachine,
  useTerminalMachines,
  useTerminalStartLabel,
} from "./terminalMachines";

/** The machines a terminal can start on, each with the folder it starts in or why it cannot. */
export function TerminalMachineItems({
  machines,
  onOpen,
}: {
  readonly machines: ReadonlyArray<TerminalMachine>;
  readonly onOpen: (machine: TerminalMachine) => void;
}) {
  const startLabel = useTerminalStartLabel();
  return machines.map((machine) => (
    <MenuItem
      key={machine.environmentId}
      disabled={!canStartTerminal(machine)}
      onClick={() => onOpen(machine)}
    >
      <EnvironmentMachineIcon aria-hidden kind={machine.kind} />
      <MenuItemLabel dir="auto">
        {machine.start === "chat" ? <b>{machine.label}</b> : machine.label}
      </MenuItemLabel>
      <MenuItemDetail>{startLabel(machine)}</MenuItemDetail>
    </MenuItem>
  ));
}

/** Stands in for the chat of a window that has none in front. No environment has this id. */
export const NO_CHAT = scopeThreadRef(EnvironmentId.make("no-chat"), ThreadId.make("no-chat"));

/**
 * The machines for a new terminal in a drawer that starts them for this chat, or for none. Empty
 * while there is no choice to make.
 */
export function useDrawerMachines(chatRef: ScopedThreadRef | null): ReadonlyArray<TerminalMachine> {
  const { project } = useToolThread(chatRef ?? NO_CHAT);
  const machines = useTerminalMachines(
    chatRef && { environmentId: chatRef.environmentId, project },
  );
  return machines.filter(canStartTerminal).length > 1 ? machines : [];
}

interface DrawerPlace {
  /** The drawer the terminal opens in, below a chat or at the bottom of a window. */
  readonly drawerRef: ScopedThreadRef;
  /** The chat whose folder its machine starts in. */
  readonly chatRef: ScopedThreadRef | null;
}

/** The list that opens a new terminal in a drawer, on the machine that is picked. */
export function DrawerMachinesPopup({
  drawerRef,
  chatRef,
  machines,
  onOpened,
  children,
  ...place
}: DrawerPlace & {
  /** Lines above the machines. */
  readonly children?: ReactNode;
  readonly machines: ReadonlyArray<TerminalMachine>;
  readonly onOpened?: (() => void) | undefined;
} & Pick<Parameters<typeof MenuPopup>[0], "anchor" | "side" | "align">) {
  return (
    <MenuPopup {...place} className="max-w-md">
      {children}
      <MenuGroup>
        <MenuGroupLabel>
          <T>New terminal on</T>
        </MenuGroupLabel>
        <TerminalMachineItems
          machines={machines}
          onOpen={(machine) => {
            startTerminalOn(drawerRef, chatRef, machine);
            onOpened?.();
          }}
        />
      </MenuGroup>
    </MenuPopup>
  );
}

/** Gives a button that shows a drawer the same list as its right-click menu. */
export function TerminalButtonMenu({
  children,
  ...popup
}: {
  readonly children: (
    openMenu: ((event: MouseEvent<HTMLElement>) => void) | undefined,
  ) => ReactNode;
} & Omit<Parameters<typeof DrawerMachinesPopup>[0], "machines" | "anchor" | "children">) {
  const machines = useDrawerMachines(popup.chatRef);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      {children(
        machines.length > 0
          ? (event) => {
              event.preventDefault();
              setAnchor(event.currentTarget);
            }
          : undefined,
      )}
      <Menu open={anchor !== null} onOpenChange={(open) => (open ? null : setAnchor(null))}>
        {anchor ? <DrawerMachinesPopup {...popup} machines={machines} anchor={anchor} /> : null}
      </Menu>
    </>
  );
}
