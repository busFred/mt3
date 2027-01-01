import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { FolderTreeIcon } from "lucide-react";
import { use, useState, type ReactNode, type Ref } from "react";

import {
  ToolbarMenuContext,
  ToolbarMenuRow,
  ToolbarOverflow,
  type ToolbarItem,
} from "../ToolbarOverflow";
import { Button } from "../ui/button";
import { Group } from "../ui/group";
import { MenuItem, MenuItemLabel } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GuestShareIndicator } from "./GuestShareControls";
import { MachineLoadButton } from "./ThreadDetailsMachineLoad";
import { ThreadHeaderVisible } from "./ThreadHeaderVisible";
import { ThreadMenuRows } from "./ThreadMenuRows";

const LEAVE_ORDER = ["machine-load", "linked", "changes", "scripts", "guest-share", "files"];

/** What follows the title in the VS Code-like layout's chat header. */
export function ChatHeaderActions({
  environmentId,
  sharedThreadRef,
  updates,
  files,
  linkedItems,
  linkedItemsRef,
  changes,
  scripts,
  isBesideChat,
  isInSameFolder,
}: {
  environmentId: EnvironmentId;
  sharedThreadRef: ScopedThreadRef | null;
  /** Never leaves for the menu: in a narrow chat it goes between the chat and its page. */
  updates: ReactNode;
  /** The last to leave, when the menu button itself would be cut off. */
  files: ReactNode;
  /** The element the branch selector puts the thread's linked items in, and its ref. */
  linkedItems: HTMLElement | null;
  linkedItemsRef: Ref<HTMLDivElement>;
  changes: ReactNode;
  scripts: ReactNode;
  /** A side chat beside its chat, whose own row shows the machine, and the changes of its folder. */
  isBesideChat: boolean;
  isInSameFolder: boolean;
}) {
  const items: ToolbarItem[] = [];
  if (updates) items.push({ id: "updates", content: updates });
  if (sharedThreadRef) {
    items.push({
      id: "guest-share",
      content: <GuestShareIndicator threadRef={sharedThreadRef} />,
    });
  }
  if (changes) {
    items.push({
      id: "changes",
      content: <ThreadHeaderVisible>{changes}</ThreadHeaderVisible>,
      menu: changes,
      menuOnly: isBesideChat && isInSameFolder,
    });
  }
  if (files) items.push({ id: "files", content: files });
  items.push({
    id: "machine-load",
    content: <MachineLoadButton environmentId={environmentId} />,
    menuOnly: isBesideChat,
  });
  items.push({
    id: "linked",
    slotRef: linkedItemsRef,
    menu: <LinkedItemsMenuRows badges={linkedItems} />,
  });
  if (scripts) items.push({ id: "scripts", content: scripts });
  return (
    <ToolbarOverflow
      items={items}
      leaveOrder={LEAVE_ORDER}
      density="compact"
      menuEnd={sharedThreadRef ? <ThreadMenuRows /> : null}
      className="[-webkit-app-region:no-drag]"
      onContextMenu={(event) => event.stopPropagation()}
    />
  );
}

/** Opens the "Files" tab of the session's folder, and beside it the folder in another program. */
export function ChatFilesButton({
  folder,
  openIn,
  onOpenFiles,
}: {
  readonly folder: string;
  readonly openIn: ReactNode;
  readonly onOpenFiles: () => void;
}) {
  const gt = useGT();
  const label = gt`Files`;
  if (use(ToolbarMenuContext) !== null) {
    return (
      <>
        <ToolbarMenuRow label={label} icon={<FolderTreeIcon />} onClick={onOpenFiles} />
        {openIn}
      </>
    );
  }
  return (
    <Group aria-label={label}>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            data-toolbar-control=""
            aria-label={label}
            onClick={onOpenFiles}
          />
        }
        label={
          <>
            {label}
            <br />
            {folder}
          </>
        }
      >
        <FolderTreeIcon />
      </SharedTooltipTrigger>
      {openIn}
    </Group>
  );
}

/** Each row presses the badge it stands for, which knows where its link opens. */
function LinkedItemsMenuRows({ badges }: { badges: HTMLElement | null }) {
  const [rows] = useState(() =>
    [...(badges?.querySelectorAll<HTMLElement>("button, a") ?? [])].map((badge) => ({
      badge,
      label: badge.getAttribute("aria-label") ?? badge.textContent,
    })),
  );
  return rows.map(({ badge, label }) => (
    <MenuItem key={label} onClick={() => badge.click()}>
      <MenuItemLabel>{label}</MenuItemLabel>
    </MenuItem>
  ));
}
