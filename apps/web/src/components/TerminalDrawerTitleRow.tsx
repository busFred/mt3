import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PlusIcon,
  SquareSplitHorizontalIcon,
  SquareSplitVerticalIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { ToolTab } from "../chatPaneLayout.logic";
import { openContextMenuFromKeyboard } from "../contextMenuSource";
import { cn } from "../lib/utils";
import type { ThreadTerminalGroup } from "../types";
import { startDrawerTerminalDrag } from "./chat/threadContextDrag";
import type { DrawerMachineTerminalView } from "./terminal/drawerMachineTerminals";
import { DrawerMachinesPopup, useDrawerMachines } from "./terminal/TerminalMachineMenu";
import { Button } from "./ui/button";
import { Menu, MenuTrigger } from "./ui/menu";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useDrawerTerminalMenu } from "./usePaneTabMenu";

function RowButton({
  label,
  disabled,
  expanded,
  onClick,
  children,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly expanded?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={label}
          aria-expanded={expanded}
          disabled={disabled}
          onClick={onClick}
        />
      }
      label={label}
    >
      {children}
    </SharedTooltipTrigger>
  );
}

function TerminalTab({
  tab,
  title,
  notice,
  selected,
  inSplit,
  canClose,
  onSelect,
  onClose,
}: {
  readonly tab: ToolTab;
  readonly title: string;
  readonly notice: string | null;
  readonly selected: boolean;
  /** Whether it shares the drawer with another terminal, beside or below it. */
  readonly inSplit: ThreadTerminalGroup["splitDirection"] | "horizontal" | null;
  readonly canClose: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const openMenu = useDrawerTerminalMenu(tab, canClose ? onClose : null);
  const Icon =
    inSplit === null
      ? SquareTerminalIcon
      : inSplit === "vertical"
        ? SquareSplitVerticalIcon
        : SquareSplitHorizontalIcon;
  return (
    <div
      data-terminal-drawer-tab=""
      onContextMenu={openMenu}
      className={cn(
        "group/terminal-tab flex max-w-80 min-w-0 shrink-0 items-center border-e border-t-2 border-e-border pe-1",
        selected
          ? "border-t-primary bg-(--surface-raised) text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "border-t-transparent text-muted-foreground hover:bg-(--surface-raised) forced-colors:border-t-0",
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        tabIndex={selected ? 0 : -1}
        onClick={onSelect}
        onKeyDown={openContextMenuFromKeyboard}
        onPointerDown={(event) => startDrawerTerminalDrag(event.nativeEvent, tab, title)}
        className="flex h-full min-w-0 cursor-pointer select-none items-center gap-1.5 px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="max-w-44 truncate">{title}</span>
        {notice === null ? null : <span className="shrink-0">· {notice}</span>}
      </button>
      {canClose ? (
        <span
          className={cn(
            "flex shrink-0",
            !selected &&
              "pointer-fine:opacity-0 group-hover/terminal-tab:opacity-100 group-focus-within/terminal-tab:opacity-100",
          )}
        >
          <Button
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt`Close ${{ title }}`}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </span>
      ) : null}
    </div>
  );
}

/** The drawer's top row in the VS Code-like layout. Folded, the drawer is only this row. */
export function TerminalDrawerTitleRow({
  threadRef,
  groups,
  activeTerminalId,
  labels,
  machineTerminals,
  folded,
  isRunning,
  canOperate,
  splitLabel,
  splitDownLabel,
  splitDisabled,
  newLabel,
  onFoldedChange,
  onSelect,
  onClose,
  onSplit,
  onSplitDown,
  onNew,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly groups: ReadonlyArray<ThreadTerminalGroup>;
  readonly activeTerminalId: string;
  readonly labels: ReadonlyMap<string, string>;
  /** Those of another machine, which stay a tab of that machine wherever they go. */
  readonly machineTerminals: ReadonlyMap<string, DrawerMachineTerminalView> | undefined;
  readonly folded: boolean;
  readonly isRunning: boolean;
  readonly canOperate: boolean;
  readonly splitLabel: string;
  readonly splitDownLabel: string;
  readonly splitDisabled: boolean;
  readonly newLabel: string;
  readonly onFoldedChange: (folded: boolean) => void;
  readonly onSelect: (terminalId: string) => void;
  readonly onClose: (terminalId: string) => void;
  readonly onSplit: () => void;
  readonly onSplitDown: () => void;
  readonly onNew: () => void;
}) {
  const gt = useGT();
  const machines = useDrawerMachines(threadRef);
  return (
    <div
      data-terminal-title-row=""
      className={cn(
        "sidebar-divider-ground isolate flex h-[2.1875rem] shrink-0 items-center gap-1 pe-1 text-foreground select-none",
        !folded && "border-b border-border",
      )}
    >
      <div className="flex shrink-0 items-center ps-1">
        <RowButton
          label={folded ? gt`Unfold the terminal` : gt`Fold the terminal to this row`}
          expanded={!folded}
          onClick={() => onFoldedChange(!folded)}
        >
          {folded ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </RowButton>
      </div>
      {groups.length === 0 ? null : (
        <div
          role="tablist"
          aria-label={gt`Terminals`}
          className="flex min-w-0 self-stretch overflow-x-auto border-s border-border [scrollbar-width:none]"
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (step === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
              return;
            const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
            const at = tabs.findIndex((entry) => entry === event.target);
            if (at === -1) return;
            event.preventDefault();
            tabs[(at + step + tabs.length) % tabs.length]?.focus();
          }}
        >
          {groups.flatMap((group) =>
            group.terminalIds.map((terminalId) => (
              <TerminalTab
                key={terminalId}
                tab={{
                  kind: "tool",
                  threadRef: machineTerminals?.get(terminalId)?.threadRef ?? threadRef,
                  surfaceId: `terminal:${terminalId}`,
                }}
                title={
                  machineTerminals?.get(terminalId)?.label ?? labels.get(terminalId) ?? gt`Terminal`
                }
                notice={machineTerminals?.get(terminalId)?.notice ?? null}
                selected={terminalId === activeTerminalId}
                inSplit={
                  group.terminalIds.length > 1 ? (group.splitDirection ?? "horizontal") : null
                }
                canClose={canOperate || machineTerminals?.has(terminalId) === true}
                onSelect={() => onSelect(terminalId)}
                onClose={() => onClose(terminalId)}
              />
            )),
          )}
        </div>
      )}
      <div className="flex shrink-0 items-center">
        <RowButton label={newLabel} disabled={!canOperate} onClick={onNew}>
          <PlusIcon />
        </RowButton>
        {machines.length === 0 ? null : (
          <Menu>
            <SharedTooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <Button
                      size="icon-micro"
                      variant="ghost"
                      aria-label={gt`New terminal on another machine`}
                    />
                  }
                />
              }
              label={gt`New terminal on another machine`}
            >
              <ChevronDownIcon />
            </SharedTooltipTrigger>
            <DrawerMachinesPopup
              threadRef={threadRef}
              machines={machines}
              align="start"
              onOpenHere={onNew}
            />
          </Menu>
        )}
      </div>
      {folded && isRunning ? (
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          <T>still running</T>
        </span>
      ) : null}
      <div className="ms-auto flex shrink-0 items-center">
        {folded || groups.length === 0 ? null : (
          <>
            <RowButton label={splitLabel} disabled={!canOperate || splitDisabled} onClick={onSplit}>
              <SquareSplitHorizontalIcon />
            </RowButton>
            <RowButton
              label={splitDownLabel}
              disabled={!canOperate || splitDisabled}
              onClick={onSplitDown}
            >
              <SquareSplitVerticalIcon />
            </RowButton>
          </>
        )}
      </div>
    </div>
  );
}
