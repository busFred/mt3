import { T, useGT } from "gt-react";
import { CopyMinusIcon, FolderPlusIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

/** Above the project folders in the VS Code-like layout. The filter narrows the whole list. */
export function SidebarProjectsHeading(props: {
  projectScope: ReactNode;
  onAddProject: () => void;
  onCollapseAll: (event: MouseEvent) => void;
}) {
  const gt = useGT();
  return (
    // Its name stands where the arrow of the headings around it leaves theirs.
    <li className="sidebar-divider-ground isolate -mb-px flex h-7.25 shrink-0 list-none items-center border-b border-sidebar-border ps-6 forced-colors:border">
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-sidebar-foreground">
        <T context="heading of the project folders">Projects</T>
      </h2>
      <div className="flex shrink-0 items-center pe-1">
        <SidebarHeaderIconButton label={gt`Collapse all`} onClick={props.onCollapseAll}>
          <CopyMinusIcon />
        </SidebarHeaderIconButton>
        {props.projectScope}
        <SidebarHeaderIconButton label={gt`Add project`} onClick={props.onAddProject}>
          <FolderPlusIcon />
        </SidebarHeaderIconButton>
      </div>
    </li>
  );
}
