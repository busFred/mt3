import { createContext, type ReactNode, use } from "react";

import { isElectron } from "~/env";
import { SidebarInset } from "./ui/sidebar";

/** Set while a page of its own shows as a tab of a group instead. */
export const PageTabContext = createContext<{ readonly focused: boolean } | null>(null);

/** What a page needs to know about where it shows. */
export function usePagePlace() {
  const tab = use(PageTabContext);
  return {
    isTab: tab !== null,
    /** Whether its top row is also the title bar of a desktop window. */
    ownsTitleBar: isElectron && tab === null,
    /** Whether it answers the keyboard: a tab does not while another group has the focus. */
    takesKeys: tab === null || tab.focused,
  };
}

/** What a page keeps while it is on screen, which its URL holds when it is no tab. */
export interface PageSearch<Search> {
  readonly search: Search;
  readonly setSearch: (
    update: (previous: Search) => Search,
    options?: { readonly replace: boolean },
  ) => void;
}

export function PageFrame({ children, ...area }: { readonly children: ReactNode }) {
  const { isTab } = usePagePlace();
  if (!isTab) {
    return (
      <SidebarInset {...area} className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
        {children}
      </SidebarInset>
    );
  }
  // The group has the window's controls above it, so nothing here leaves room for them.
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden overscroll-y-none [--workspace-controls-right:0.75rem] [--workspace-controls-top:0px] [--workspace-native-controls-inset:0px]">
      {children}
    </div>
  );
}
