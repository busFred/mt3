import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, FileChartColumnIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type MouseEvent,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  closeColumnTabs,
  openSideChatInTab,
  openUpdatePage,
  putColumnBehind,
  releaseSideChat,
  updateChatPages,
  updatePageTab,
} from "~/chatPaneActions";
import { ComposerHandleContext, type ComposerHandleRef } from "~/composerHandleContext";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { scrollStripByWheel } from "~/lib/stripWheel";
import { preserveFocusOnPanePointer } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  columnTabId,
  isPageTab,
  keepColumnPage,
  type PageColumn,
  showColumnTab,
  sideChatTabId,
  unusedHalf,
} from "~/pageColumn.logic";
import { useQuietThreadShell } from "~/state/entities";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { ChatTabStatusIcon } from "../ChatPaneHost";
import { ChatPaneSlots } from "../ChatPaneTitleBar";
import { startColumnPageDrag } from "../chat/threadContextDrag";
import { UnusedHalfLayer } from "../chat/UnusedHalfLayer";
import { needsYouSurfaceClassName } from "../sidebar/needsYouSurface";
import { TabFrame, TabList, TabTitle } from "../TabFrame";
import { ThreadRouteView } from "../ThreadRouteView";
import { ThreadTitleInput } from "../ThreadTitleInput";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useColumnPageMenu } from "../usePaneTabMenu";
import { useTabLongWait, useTabNeedsYou } from "../WaitingTabs";
import { UpdateMark } from "./UpdateMark";
import UpdatePage from "./UpdatePage";

/** The tab of a side chat, which waits for the user as its tab in a group does. */
function SideChatTab({
  chatRef,
  threadRef,
  selected,
  isPreview,
  onRename,
  isRenaming,
  onMenu,
  ...props
}: {
  readonly chatRef: ScopedThreadRef;
  readonly threadRef: ScopedThreadRef;
  readonly isPreview: boolean;
  readonly isRenaming: boolean;
  readonly onRename: (renaming: boolean) => void;
} & Pick<ComponentProps<typeof TabFrame>, "selected" | "onShow" | "onClose" | "onMenu">) {
  const gt = useGT();
  const windowId = paneWindowIdOf(useOwnerWindow());
  const shell = useQuietThreadShell(threadRef);
  const title = shell?.title ?? gt`Side chat`;
  const tab = { kind: "server", threadRef } as const;
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  const isLeft =
    shell !== null &&
    (shell.lineage.sideChat !== true || shell.lineage.parentThreadId !== chatRef.threadId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server, or another client, makes a side chat a session, which has no place beside a chat
  useEffect(() => {
    if (isLeft) releaseSideChat(threadRef, windowId);
  }, [isLeft, threadRef, windowId]);
  return (
    <TabFrame
      {...props}
      title={title}
      selected={selected}
      needsYou={needsYou}
      onDoubleClick={() =>
        updateChatPages(chatRef, windowId, (now) =>
          keepColumnPage(now, sideChatTabId(threadRef.threadId)),
        )
      }
      onMenu={onMenu}
      onPointerDown={(event) => startColumnPageDrag(event, tab, title)}
      className={cn(needsYou && needsYouSurfaceClassName(selected, "tab", longWait))}
      nameInput={
        isRenaming ? (
          <ThreadTitleInput
            threadRef={threadRef}
            title={title}
            onDone={() => onRename(false)}
            className="mx-1 w-40"
          />
        ) : null
      }
    >
      <ChatTabStatusIcon tab={tab} />
      <span dir={textDirection(title)} className="flex min-w-0">
        <TabTitle isPreview={isPreview} title={title} />
      </span>
    </TabFrame>
  );
}

/** A side chat as its own tab draws it, with the message box and the keys while it is in use. */
function SideChatView({
  chatRef,
  threadRef,
}: {
  readonly chatRef: ScopedThreadRef;
  readonly threadRef: ScopedThreadRef;
}) {
  const windowId = paneWindowIdOf(useOwnerWindow());
  const slots = use(ChatPaneSlots);
  const ownComposer = useRef<ComposerHandleRef["current"]>(null);
  const { focused = false, live = false, background = false, composer } = slots?.sideChat ?? {};
  const takeUse = () => putColumnBehind(chatRef, windowId, false);
  return (
    <div
      data-column-chat={threadRef.threadId}
      data-column-chat-in-use={focused}
      className="flex min-h-0 min-w-0 flex-1"
      onPointerDownCapture={(event) => {
        if (!focused) preserveFocusOnPanePointer(event.currentTarget);
        takeUse();
      }}
      onFocusCapture={takeUse}
    >
      <ComposerHandleContext value={live ? (composer ?? ownComposer) : ownComposer}>
        <ChatPaneSlots
          value={{
            focused,
            visible: slots?.visible === true,
            pages: null,
            besideChat: chatRef,
            sideChat: null,
          }}
        >
          <ThreadRouteView
            target={{ kind: "server", threadRef }}
            background={background}
            unfocused={!live}
            pane
          />
        </ChatPaneSlots>
      </ComposerHandleContext>
    </div>
  );
}

/**
 * The update pages and side chats beside a chat, or over it where both have no room, with a tab
 * for each.
 */
export function ChatPages({
  threadRef,
  pages: column,
  cwd,
  visible,
  isCover,
  style,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pages: PageColumn;
  readonly cwd: string | undefined;
  readonly visible: boolean;
  readonly isCover: boolean;
  readonly style?: CSSProperties | undefined;
}) {
  const gt = useGT();
  const windowId = paneWindowIdOf(useOwnerWindow());
  const threadKey = scopedThreadKey(threadRef);
  const rows = useAtomValue(sessionUpdateRowsAtom(threadKey));
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const openMenu = useColumnPageMenu(threadRef, column, setRenamingId);
  const tabs = column.pages.map((tab) => {
    const id = columnTabId(tab);
    if (!isPageTab(tab)) return { id, sideChatRef: { ...threadRef, threadId: tab.sideChat } };
    const row = rows.find((entry) => entry.id === tab.id);
    const name =
      (row?.name ?? tab.name) || gt({ context: "name of an update page not read yet" })`Update`;
    return { id, sideChatRef: null, page: { id: tab.id, name }, mark: row?.mark };
  });
  const shown = tabs.find(({ id }) => id === column.shownId)!;
  const update = (change: (column: PageColumn) => PageColumn | null) =>
    updateChatPages(threadRef, windowId, change);
  const show = (id: string) => update((now) => showColumnTab(now, id));
  const close = (id: string) => closeColumnTabs(threadRef, windowId, [id]);
  return (
    <div
      {...workspaceAreaProps("panel", 4, gt`Updates and side chats beside the chat`)}
      data-workspace-focus-key={`panel:pages:${threadKey}`}
      data-chat-pages=""
      style={style}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-background outline-none",
        isCover ? "absolute inset-0 z-30" : "relative shrink-0 border-s border-border",
      )}
    >
      <div
        data-chat-pane-tab-bar=""
        // The close key acts on the shown tab from here, so the side chat's other keys do too.
        onFocusCapture={({ target, currentTarget }) => {
          if (!shown.sideChatRef || column.isBehind !== true || !target.matches(":focus-visible"))
            return;
          preserveFocusOnPanePointer(currentTarget.closest<HTMLElement>("[data-chat-pages]")!);
          putColumnBehind(threadRef, windowId, false);
        }}
        className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border px-1.5"
      >
        <div
          ref={(element) => (element ? scrollStripByWheel(element) : undefined)}
          data-chat-pane-tabs=""
          className="flex min-w-0 gap-0.5 self-end overflow-x-auto [scrollbar-width:none]"
        >
          <TabList
            label={gt`Open updates and side chats`}
            count={tabs.length}
            selected={tabs.indexOf(shown)}
            onShow={(index) => show(tabs[index]!.id)}
          >
            {tabs.map((tab) => {
              const { id } = tab;
              const common = {
                selected: id === column.shownId,
                onShow: () => show(id),
                onClose: () => close(id),
                onMenu: (event: MouseEvent) => void openMenu(event, id),
              };
              if (tab.sideChatRef)
                return (
                  <SideChatTab
                    key={id}
                    {...common}
                    chatRef={threadRef}
                    threadRef={tab.sideChatRef}
                    isPreview={column.previewId === id}
                    isRenaming={renamingId === id}
                    onRename={(isRenaming) => setRenamingId(isRenaming ? id : null)}
                  />
                );
              const { name } = tab.page;
              return (
                <TabFrame
                  key={id}
                  {...common}
                  title={name}
                  onDoubleClick={() => update((now) => keepColumnPage(now, id))}
                  onPointerDown={(event) =>
                    startColumnPageDrag(event, updatePageTab(threadRef, id), name)
                  }
                  mark={tab.mark ? <UpdateMark mark={tab.mark} /> : null}
                >
                  <FileChartColumnIcon aria-hidden className="size-4 shrink-0" />
                  <span dir={textDirection(name)} className="flex min-w-0">
                    <TabTitle isPreview={column.previewId === id} title={name} />
                  </span>
                </TabFrame>
              );
            })}
          </TabList>
        </div>
        <span aria-hidden className="flex-1" />
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              className="shrink-0"
              aria-label={gt`Open in new tab`}
              onClick={() =>
                shown.sideChatRef
                  ? openSideChatInTab(shown.sideChatRef, windowId)
                  : openUpdatePage(threadRef, shown.page, "kept", windowId, "tab")
              }
            />
          }
          label={gt`Open in new tab`}
          side="bottom"
        >
          <ExternalLinkIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              className="me-1 shrink-0"
              aria-label={gt`Close the column`}
              onClick={() =>
                closeColumnTabs(
                  threadRef,
                  windowId,
                  tabs.map(({ id }) => id),
                )
              }
            />
          }
          label={gt`Close the column`}
          side="bottom"
        >
          <XIcon />
        </SharedTooltipTrigger>
      </div>
      {shown.sideChatRef ? (
        <SideChatView key={shown.id} chatRef={threadRef} threadRef={shown.sideChatRef} />
      ) : (
        <UpdatePage
          key={shown.id}
          threadRef={threadRef}
          pageId={shown.page.id}
          name={shown.page.name}
          cwd={cwd}
          visible={visible}
          besideChat={isCover ? "covers" : "beside"}
        />
      )}
      {!isCover && unusedHalf(column) === "side" ? <UnusedHalfLayer className="-start-px" /> : null}
    </div>
  );
}

/** Where a dragged page or side chat goes back beside its chat. */
export function PageDropSpot({
  title,
  isFree,
  style,
}: {
  readonly title: string;
  /** Whether it has its own room beside the chat, or lies over the pages that are there. */
  readonly isFree: boolean;
  /** Its width beside the chat; without one it lies over the chat's end half. */
  readonly style?: CSSProperties | undefined;
}) {
  return (
    <div
      style={style}
      className={cn(
        "pointer-events-none flex bg-background p-2",
        style && isFree
          ? "shrink-0 border-s border-border"
          : cn("absolute inset-y-0 end-0 z-40", !style && "w-1/2"),
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 border-2 border-dashed border-primary bg-primary/12 px-4 text-center text-sm font-semibold text-foreground">
        <T>Drop here</T>
        <span className="max-w-full wrap-anywhere">
          <T>
            <Var>
              <bdi>{title}</bdi>
            </Var>{" "}
            goes back into this chat
          </T>
        </span>
      </div>
    </div>
  );
}
