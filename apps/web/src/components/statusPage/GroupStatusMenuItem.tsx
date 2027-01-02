import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { FileChartColumnIcon } from "lucide-react";

import { useFiguresAndUpdatesEnabled } from "../chat/figuresAndUpdatesEnabled";
import { MenuItem } from "../ui/menu";
import { useOpenStatus } from "./useOpenStatus";

/**
 * Opens the Status page of a group from its menu.
 * @public
 */
export function GroupStatusMenuItem({
  groupId,
  environmentId,
}: {
  readonly groupId: string;
  /** Of a session in the group, whose settings say whether there are such pages. */
  readonly environmentId: EnvironmentId;
}) {
  const open = useOpenStatus();
  if (!useFiguresAndUpdatesEnabled(environmentId)) return null;
  return (
    <MenuItem onClick={() => open.ofGroup(groupId)}>
      <FileChartColumnIcon />
      <T>Status of the group</T>
    </MenuItem>
  );
}
