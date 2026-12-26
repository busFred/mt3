import { T, useGT } from "gt-react";
import { CopyMinusIcon, FolderPlusIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { cn } from "~/lib/utils";
import type { Workspace } from "../../workspaces/types";
import { NewTaskButton, type OpenTaskEditor } from "./SidebarTaskList";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export type SidebarListTab = "projects" | "tasks";

export const sidebarListTabId = (listId: string, tab: SidebarListTab) => `${listId}-${tab}-tab`;
/** The project folders stand in the list itself; every other tab has a panel. */
export const sidebarListPanelId = (listId: string, tab: SidebarListTab) =>
  tab === "projects" ? listId : `${listId}-${tab}`;

/**
 * Above the project folders in the VS Code-like layout, with tabs for what can stand in their
 * place. The filter narrows the whole list.
 */
export function SidebarProjectsHeading(props: {
  projectScope: ReactNode;
  onAddProject: () => void;
  onCollapseAll: (event: MouseEvent) => void;
  /** The list the project folders stand in. */
  listId: string;
  /** Null where there is nothing to choose. */
  tabs: {
    offered: ReadonlyArray<SidebarListTab>;
    open: SidebarListTab;
    onOpen: (tab: SidebarListTab) => void;
  } | null;
  /** The workspace this window belongs to. */
  workspace: Workspace | null;
  onOpenTaskEditor: (open: OpenTaskEditor) => void;
}) {
  const gt = useGT();
  const { tabs, listId } = props;
  const moveByKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || !tabs) return;
    event.preventDefault();
    const { offered } = tabs;
    const step = event.key === "ArrowLeft" ? -1 : 1;
    const next =
      event.key === "Home"
        ? offered[0]!
        : event.key === "End"
          ? offered.at(-1)!
          : offered[(offered.indexOf(tabs.open) + step + offered.length) % offered.length]!;
    tabs.onOpen(next);
    event.currentTarget
      .querySelector<HTMLElement>(`[id="${CSS.escape(sidebarListTabId(listId, next))}"]`)
      ?.focus();
  };
  const tab = (name: SidebarListTab, content: ReactNode) => {
    const selected = tabs?.open === name;
    return (
      <button
        type="button"
        role="tab"
        id={sidebarListTabId(listId, name)}
        aria-selected={selected}
        aria-controls={
          name === "projects" || selected ? sidebarListPanelId(listId, name) : undefined
        }
        tabIndex={selected ? 0 : -1}
        onClick={() => tabs?.onOpen(name)}
        data-sidebar-list-tab=""
        className={cn(
          // In a list narrow for its font the room beside the words goes, not the words.
          "flex h-full min-w-0 px-3.5 @max-[15.55rem]/list-tabs:px-1.5 @max-[13.45rem]/list-tabs:px-0.5 cursor-pointer items-center border-e border-t-2 border-e-sidebar-border text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          selected
            ? "border-t-primary bg-(--surface-raised) font-semibold text-sidebar-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
            : "border-t-transparent font-medium text-sidebar-muted-foreground hover:bg-(--surface-raised) forced-colors:border-t-0",
        )}
      >
        <span className="min-w-0 truncate">{content}</span>
      </button>
    );
  };
  return (
    <li
      className={cn(
        "@container/list-tabs sidebar-divider-ground isolate -mb-px flex h-8 shrink-0 list-none items-center border-b border-sidebar-border",
        !tabs && "ps-1.5",
      )}
    >
      {tabs ? (
        <div
          role="tablist"
          aria-label={gt`What the list shows`}
          className="flex h-full min-w-0 flex-1"
          onKeyDown={moveByKey}
        >
          {tab("projects", <T context="heading of the project folders">Projects</T>)}
          {tab("tasks", <T context="tab with the scheduled tasks">Tasks</T>)}
        </div>
      ) : (
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-sidebar-foreground">
          <T context="heading of the project folders">Projects</T>
        </h2>
      )}
      <div className="flex shrink-0 items-center pe-1 @max-[13.45rem]/list-tabs:pe-0">
        {tabs?.open === "tasks" ? (
          <NewTaskButton workspace={props.workspace} onOpenEditor={props.onOpenTaskEditor} />
        ) : (
          <>
            <SidebarHeaderIconButton label={gt`Collapse all`} onClick={props.onCollapseAll}>
              <CopyMinusIcon />
            </SidebarHeaderIconButton>
            {props.projectScope}
            <SidebarHeaderIconButton label={gt`Add project`} onClick={props.onAddProject}>
              <FolderPlusIcon />
            </SidebarHeaderIconButton>
          </>
        )}
      </div>
    </li>
  );
}
