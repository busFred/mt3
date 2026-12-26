import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { FolderClosedIcon } from "lucide-react";

import { useRemoteFolder } from "../../remoteFolder";
import { MenuItem, MenuItemDetail, MenuItemLabel } from "../ui/menu";

/** Opens another machine's folder in this computer's file manager. Nothing for a folder that is here. */
export function RemoteFileManagerItem({
  environmentId,
  path,
  isFile,
}: {
  readonly environmentId: EnvironmentId;
  readonly path: string | null;
  readonly isFile: boolean;
}) {
  const gt = useGT();
  const folder = useRemoteFolder(environmentId);
  if (folder === null) return null;
  return (
    <MenuItem
      disabled={path === null}
      onClick={() => {
        if (path !== null) void folder.open(path, isFile);
      }}
    >
      <FolderClosedIcon aria-hidden="true" />
      <MenuItemLabel>{gt`File manager`}</MenuItemLabel>
      {folder.missing === null ? null : <MenuItemDetail>{folder.missing}</MenuItemDetail>}
    </MenuItem>
  );
}
