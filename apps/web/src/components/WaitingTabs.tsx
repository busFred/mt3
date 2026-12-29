import { useAtomValue } from "@effect/atom-react";
import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import { chatTabKey, type PaneTab } from "../chatPaneLayout.logic";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadShells } from "../state/threads";
import { chatsNeedingYou } from "./sidebar/needsYou.logic";
import type { NeedsYouKind } from "./sidebar/needsYouKind";
import type { LongWait } from "./sidebar/needsYouSurface";
import { sessionChildrenAtom } from "./sidebar/SidebarSessionChildren";
import { useLongWait } from "./sidebar/useLongWait";
import { resolveThreadLastVisitedAt } from "./Sidebar.logic";
import { useThreadShell } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const chatsNeedingYouAtom = Atom.make((get) => {
  const threads = get(environmentThreadShells.threadShellsAtom);
  const now = Date.now();
  // The end of a snooze changes no thread, so it has to be waited for.
  let nextWake: number | null = null;
  for (const { snoozedUntil } of threads) {
    const wake = snoozedUntil == null ? Number.NaN : Date.parse(snoozedUntil);
    if (wake > now && (nextWake === null || wake < nextWake)) nextWake = wake;
  }
  get.addFinalizer(deadlineStore(nextWake).subscribe(() => get.refreshSelf()));
  return chatsNeedingYou(
    threads,
    new Date(now).toISOString(),
    (key) => get(sessionChildrenAtom).childrenBySession.get(key) ?? [],
  );
}).pipe(Atom.withLabel("web-chats-needing-you"));

/** The keys of the tabs that wait for the user, one a line, in the order of the session list. */
export const waitingTabKeysAtom = Atom.make((get) =>
  [...get(chatsNeedingYouAtom).keys()]
    .flatMap((key) => {
      const threadRef = parseScopedThreadKey(key);
      return threadRef ? [chatTabKey({ kind: "server", threadRef })] : [];
    })
    .join("\n"),
).pipe(Atom.withLabel("web-waiting-tab-keys"));

export const isTabWaiting = (tab: PaneTab) =>
  appAtomRegistry.get(waitingTabKeysAtom).split("\n").includes(chatTabKey(tab));

const waitOf = (tab: PaneTab, chats: ReturnType<typeof chatsNeedingYou>) =>
  tab.kind === "server" ? chats.get(scopedThreadKey(tab.threadRef)) : undefined;

/** What the chat in this tab waits for, as its session's row in the list shows it. */
export const useTabNeedsYou = (tab: PaneTab): NeedsYouKind | undefined =>
  useAtomValue(chatsNeedingYouAtom, (chats) => waitOf(tab, chats)?.kind);

/** Whether the chat in this tab has waited too long, as its session's row in the list shows it. */
export function useTabLongWait(tab: PaneTab): LongWait | null {
  const since = useAtomValue(chatsNeedingYouAtom, (chats) => waitOf(tab, chats)?.since);
  const threadRef = tab.kind === "server" && since != null ? tab.threadRef : null;
  const shell = useThreadShell(threadRef);
  const localLastVisitedAt = useUiStateStore((state) =>
    threadRef === null ? undefined : state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  return useLongWait({
    since,
    tags: shell?.source.tags,
    lastVisitedAt: resolveThreadLastVisitedAt(shell?.lastVisitedAt, localLastVisitedAt),
  });
}

/**
 * At one end of the strip: a mark for a waiting tab that is scrolled out of sight there. It stands
 * in the strip itself and sticks to its end, so nothing has to follow the scrolling.
 */
export function WaitingTabMark({
  tabs,
  end,
}: {
  readonly tabs: readonly PaneTab[];
  readonly end: boolean;
}) {
  const waiting = useAtomValue(chatsNeedingYouAtom, (chats) =>
    tabs.flatMap((tab) => (waitOf(tab, chats) === undefined ? [] : [chatTabKey(tab)])).join(" "),
  );
  return waiting === "" ? null : <Mark key={`${waiting}:${tabs.length}`} end={end} />;
}

function Mark({ end }: { readonly end: boolean }) {
  const gt = useGT();
  const [place, setPlace] = useState<HTMLElement | null>(null);
  const [nearest, setNearest] = useState<Element | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser tells which waiting tabs are scrolled out of the strip
  useEffect(() => {
    const strip = place?.closest<HTMLElement>("[data-chat-pane-tabs]");
    const view = strip?.ownerDocument.defaultView;
    if (!strip || !view) return;
    const out = new Set<Element>();
    const observer = new view.IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting, boundingClientRect: tab, rootBounds } of entries) {
          const middle = rootBounds === null ? 0 : (rootBounds.left + rootBounds.right) / 2;
          const isRight = tab.left > middle;
          const atEnd = isRight === (view.getComputedStyle(strip).direction !== "rtl");
          if (!isIntersecting && atEnd === end) out.add(target);
          else out.delete(target);
        }
        // The nearest one: the last before the strip, the first after it.
        const inOrder = [...strip.querySelectorAll<HTMLElement>("[data-needs-you]")].filter((tab) =>
          out.has(tab),
        );
        setNearest((end ? inOrder[0] : inOrder.at(-1)) ?? null);
      },
      { root: strip, threshold: 0.25 },
    );
    for (const tab of strip.querySelectorAll("[data-needs-you]")) observer.observe(tab);
    return () => observer.disconnect();
  }, [place, end]);
  return (
    <span
      ref={setPlace}
      className={cn(
        "sticky z-20 w-0 self-stretch",
        end ? "end-0" : "start-[calc(var(--stuck-tabs,0)*2rem)]",
      )}
    >
      {nearest === null ? null : (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-waiting-tab-mark={end ? "end" : "start"}
              aria-label={gt`Show the tab that waits for you`}
              className={cn(
                "absolute inset-y-0 w-2.5 cursor-pointer border-y-0 border-attention-edge bg-attention outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                end ? "end-0" : "start-0",
              )}
              onClick={() => nearest.scrollIntoView({ block: "nearest", inline: "center" })}
            />
          }
          label={gt`Show the tab that waits for you`}
          side="bottom"
        />
      )}
    </span>
  );
}
