import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { useTerminalUiStateStore } from "../../terminalUiStateStore";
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
import { addMachineTerminalToDrawer } from "./drawerMachineTerminals";
import {
  canStartTerminal,
  type TerminalMachine,
  useTerminalMachines,
  useTerminalStartLabel,
} from "./terminalMachines";
import { useThreadTerminalActions } from "./useThreadTerminalActions";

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

/** The machines for a new terminal below a chat. Empty while there is no choice to make. */
export function useDrawerMachines(threadRef: ScopedThreadRef): ReadonlyArray<TerminalMachine> {
  const { project } = useToolThread(threadRef);
  const machines = useTerminalMachines({ environmentId: threadRef.environmentId, project });
  return project !== null && machines.filter(canStartTerminal).length > 1 ? machines : [];
}

/** The list that opens a new terminal below a chat, on the machine that is picked. */
export function DrawerMachinesPopup({
  threadRef,
  machines,
  onOpenHere,
  onOpened,
  ...place
}: {
  readonly threadRef: ScopedThreadRef;
  readonly machines: ReadonlyArray<TerminalMachine>;
  readonly onOpenHere: () => void;
  readonly onOpened?: (() => void) | undefined;
} & Pick<Parameters<typeof MenuPopup>[0], "anchor" | "side" | "align">) {
  return (
    <MenuPopup {...place} className="max-w-md">
      <MenuGroup>
        <MenuGroupLabel>
          <T>New terminal on</T>
        </MenuGroupLabel>
        <TerminalMachineItems
          machines={machines}
          onOpen={({ environmentId, cwd }) => {
            if (cwd === null) onOpenHere();
            else addMachineTerminalToDrawer(threadRef, { environmentId, cwd });
            onOpened?.();
          }}
        />
      </MenuGroup>
    </MenuPopup>
  );
}

function ButtonMachinesPopup({
  threadRef,
  ...popup
}: Omit<Parameters<typeof DrawerMachinesPopup>[0], "machines" | "onOpenHere">) {
  const { launchTerminal } = useThreadTerminalActions(threadRef);
  return (
    <DrawerMachinesPopup
      {...popup}
      threadRef={threadRef}
      machines={useDrawerMachines(threadRef)}
      onOpenHere={() => {
        void launchTerminal({
          place: (terminalId) =>
            useTerminalUiStateStore.getState().newTerminal(threadRef, terminalId),
        })?.result;
      }}
    />
  );
}

/** Gives a button that shows the terminals below a chat the same list as its right-click menu. */
export function TerminalButtonMenu({
  threadRef,
  children,
  ...popup
}: {
  readonly threadRef: ScopedThreadRef;
  readonly children: (
    openMenu: ((event: MouseEvent<HTMLElement>) => void) | undefined,
  ) => ReactNode;
} & Omit<Parameters<typeof ButtonMachinesPopup>[0], "anchor">) {
  const hasChoice = useDrawerMachines(threadRef).length > 0;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      {children(
        hasChoice
          ? (event) => {
              event.preventDefault();
              setAnchor(event.currentTarget);
            }
          : undefined,
      )}
      <Menu open={anchor !== null} onOpenChange={(open) => (open ? null : setAnchor(null))}>
        {anchor ? <ButtonMachinesPopup {...popup} threadRef={threadRef} anchor={anchor} /> : null}
      </Menu>
    </>
  );
}
