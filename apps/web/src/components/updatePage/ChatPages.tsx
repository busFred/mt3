import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, FileChartColumnIcon, MessageSquareIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type MouseEvent,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  closeColumnTabs,
  focusShownTab,
  keepChatPaneTab,
  openInOwnTab,
  openUpdatePage,
  putColumnBehind,
  releaseSideChat,
  updateChatPages,
} from "~/chatPaneActions";
import { columnPaneTab, isChatTab, type ToolTab } from "~/chatPaneLayout.logic";
import { markColumnCover } from "~/columnCover";
import { ComposerHandleContext, type ComposerHandleRef } from "~/composerHandleContext";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { scrollStripByWheel } from "~/lib/stripWheel";
import { preserveFocusOnPanePointer } from "~/lib/terminalFocus";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import {
  columnTabId,
  isPageTab,
  isPreviewTab,
  type PageColumn,
  setColumnBehind,
  showColumnTab,
  shownSideTab,
  unusedHalf,
} from "~/pageColumn.logic";
import { useQuietThreadShell } from "~/state/entities";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { ChatTabStatusIcon, ToolPaneBody, useToolTabParts } from "../ChatPaneHost";
import { ChatPaneSlots } from "../ChatPaneTitleBar";
import { BackgroundThreadContext, HiddenThreadContext } from "../chat/backgroundThread";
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
import StatusPage from "../statusPage/StatusPage";
import { isStatusPage } from "../statusPage/statusPageId";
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
      onDoubleClick={() => keepChatPaneTab(tab, windowId)}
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
            paneFocused: focused,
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

/** The tab of a tool, which has all that its tab in a group has. */
function ToolColumnTab({
  chatRef,
  tab,
  isPreview,
  onMenu,
  onKeep,
  ...props
}: {
  readonly chatRef: ScopedThreadRef;
  readonly tab: ToolTab;
  readonly isPreview: boolean;
  readonly onMenu: (
    event: MouseEvent,
    tool: Parameters<ReturnType<typeof useColumnPageMenu>>[2],
  ) => void;
  readonly onKeep: () => void;
} & Pick<ComponentProps<typeof TabFrame>, "selected" | "onShow">) {
  const { close, menuEntries, ...parts } = useToolTabParts({
    tab,
    isPreview,
    hintOwner: tab.threadRef.threadId !== chatRef.threadId,
  });
  return (
    <TabFrame
      {...props}
      {...parts}
      onClose={close}
      onDoubleClick={onKeep}
      onMenu={(event) => onMenu(event, { tab, menuEntries })}
      onPointerDown={(event) => startColumnPageDrag(event, tab, parts.title)}
    />
  );
}

/**
 * What stands beside a chat, with a tab for each. Where both have no room it lies over the chat,
 * and a first tab shows that chat again, below the same strip.
 */
export function ChatPages({
  threadRef,
  chat,
  pages: column,
  cwd,
  visible,
  isCover,
  style,
}: {
  readonly threadRef: ScopedThreadRef;
  /** The chat as a tab, which before its first message is its draft. */
  readonly chat: ThreadRouteTarget;
  readonly pages: PageColumn;
  readonly cwd: string | undefined;
  readonly visible: boolean;
  readonly isCover: boolean;
  readonly style?: CSSProperties | undefined;
}) {
  const gt = useGT();
  const windowId = paneWindowIdOf(useOwnerWindow());
  const { environmentId, threadId } = threadRef;
  const threadKey = scopedThreadKey(threadRef);
  const isFocused = use(ChatPaneSlots)?.paneFocused === true;
  const isHidden = use(HiddenThreadContext);
  const rows = useAtomValue(sessionUpdateRowsAtom(threadKey));
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const openMenu = useColumnPageMenu(threadRef, column, setRenamingId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only layout knows that the chat has no room, and the code that opens tabs for an agent asks for it
  useLayoutEffect(
    () => (isCover ? markColumnCover(windowId, { environmentId, threadId }) : undefined),
    [isCover, windowId, environmentId, threadId],
  );
  const tabs = column.pages.map((entry) => {
    const id = columnTabId(entry);
    const tab = columnPaneTab(threadRef, entry);
    const isPreview = isPreviewTab(column, entry);
    if (!isPageTab(entry)) return { id, tab, isPreview, page: null };
    const row = rows.find((other) => other.id === entry.id);
    const name =
      (row?.name ?? entry.name) || gt({ context: "name of an update page not read yet" })`Update`;
    return { id, tab, isPreview, page: { id: entry.id, name, mark: row?.mark } };
  });
  const isChatShown = isCover && column.isBehind === true;
  const shown = tabs.find(({ id }) => id === column.shownId)!;
  const isSide = shownSideTab(column) !== null;
  const takeUse = () => putColumnBehind(threadRef, windowId, false);
  const update = (change: (column: PageColumn) => PageColumn | null) =>
    updateChatPages(threadRef, windowId, change);
  const show = (id: string) => update((now) => showColumnTab(now, id));
  const showChat = () => update((now) => setColumnBehind(now, true));
  const places = [
    ...(isCover ? [showChat] : []),
    ...tabs.map(
      ({ id }) =>
        () =>
          show(id),
    ),
  ];
  return (
    <div
      data-chat-pages={threadKey}
      data-chat-pages-strip={isChatShown ? "" : undefined}
      style={style}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-background",
        isChatShown
          ? "absolute inset-x-0 top-0 z-30"
          : isCover
            ? "absolute inset-0 z-30"
            : "relative shrink-0 border-s border-border",
      )}
    >
      <div
        data-chat-pane-tab-bar=""
        // The close key acts on the shown tab from here, so the side chat's other keys do too.
        onFocusCapture={({ target, currentTarget }) => {
          if (isCover || !isSide || !column.isBehind || !target.matches(":focus-visible")) return;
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
            label={gt`Tabs of this chat`}
            count={places.length}
            selected={isChatShown ? 0 : tabs.indexOf(shown) + (isCover ? 1 : 0)}
            onShow={(index) => places[index]!()}
          >
            {isCover ? (
              <TabFrame
                title={gt`Chat`}
                selected={isChatShown}
                onShow={() => {
                  showChat();
                  focusShownTab(windowId);
                }}
              >
                <ChatTabStatusIcon tab={chat}>
                  <MessageSquareIcon aria-hidden className="size-3.5" />
                </ChatTabStatusIcon>
                <TabTitle isPreview={false} title={gt`Chat`} />
              </TabFrame>
            ) : null}
            {tabs.map(({ id, tab, page, isPreview }) => {
              const common = {
                selected: !isChatShown && id === column.shownId,
                onShow: () => show(id),
                onClose: () => closeColumnTabs(threadRef, windowId, [id]),
                onMenu: (event: MouseEvent) => void openMenu(event, id),
              };
              if (isChatTab(tab))
                return (
                  <SideChatTab
                    key={id}
                    {...common}
                    chatRef={threadRef}
                    threadRef={tab.threadRef}
                    isPreview={isPreview}
                    isRenaming={renamingId === id}
                    onRename={(isRenaming) => setRenamingId(isRenaming ? id : null)}
                  />
                );
              if (page === null)
                return (
                  <ToolColumnTab
                    key={id}
                    selected={common.selected}
                    onShow={common.onShow}
                    chatRef={threadRef}
                    tab={tab}
                    isPreview={isPreview}
                    onMenu={(event, tool) => void openMenu(event, id, tool)}
                    onKeep={() => keepChatPaneTab(tab, windowId)}
                  />
                );
              const { name, mark } = page;
              return (
                <TabFrame
                  key={id}
                  {...common}
                  title={name}
                  onDoubleClick={() => keepChatPaneTab(tab, windowId)}
                  onPointerDown={(event) => startColumnPageDrag(event, tab, name)}
                  mark={mark ? <UpdateMark mark={mark} /> : null}
                >
                  <FileChartColumnIcon aria-hidden className="size-4 shrink-0" />
                  <span dir={textDirection(name)} className="flex min-w-0">
                    <TabTitle isPreview={isPreview} title={name} />
                  </span>
                </TabFrame>
              );
            })}
          </TabList>
        </div>
        <span aria-hidden className="flex-1" />
        {isChatShown ? null : (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                className="shrink-0"
                aria-label={gt`Open in new tab`}
                onClick={() =>
                  shown.page
                    ? openUpdatePage(threadRef, shown.page, "kept", windowId, "tab")
                    : openInOwnTab(shown.tab, windowId)
                }
              />
            }
            label={gt`Open in new tab`}
            side="bottom"
          >
            <ExternalLinkIcon />
          </SharedTooltipTrigger>
        )}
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
      {isChatShown ? null : isChatTab(shown.tab) ? (
        <SideChatView key={shown.id} chatRef={threadRef} threadRef={shown.tab.threadRef} />
      ) : shown.page ? (
        <div
          {...workspaceAreaProps("panel", 4, shown.page.name)}
          data-workspace-focus-key={`panel:${shown.id}:${threadKey}`}
          className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          {isStatusPage(shown.page.id) ? (
            <StatusPage
              key={shown.id}
              threadRef={threadRef}
              pageId={shown.page.id}
              visible={visible}
              besideChat={isCover ? "covers" : "beside"}
            />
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
        </div>
      ) : (
        // A click in a tool of a side chat gives that side chat the keys. As in a group, the tool
        // has its own while its chat stands down for it.
        <div
          className="flex min-h-0 min-w-0 flex-1"
          onPointerDownCapture={takeUse}
          onFocusCapture={takeUse}
        >
          <BackgroundThreadContext value={isHidden}>
            <ToolPaneBody tab={shown.tab} visible={visible} focused={isFocused} />
          </BackgroundThreadContext>
        </div>
      )}
      {!isCover && unusedHalf(column) === "side" ? <UnusedHalfLayer className="-start-px" /> : null}
    </div>
  );
}

/** Where a dragged tab goes back beside its chat. */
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
