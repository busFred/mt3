import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { TRAY_SQUARES } from "@t3tools/shared/workspaces";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  ChevronLeftIcon,
  ClockIcon,
  PinIcon,
  SettingsIcon,
} from "lucide-react";
import { type DragEvent, type MouseEvent, type ReactNode, useEffect, useState } from "react";

import { APP_BASE_NAME } from "../branding";
import { NEEDS_YOU_ICONS } from "../components/sidebar/needsYouIcons";
import { needsYouSurfaceClassName } from "../components/sidebar/needsYouSurface";
import { SIDEBAR_BAND_TINT_CLASS_NAME } from "../components/sidebar/SidebarSectionLine";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { isContextMenuOpen, showContextMenuFallback } from "../contextMenuFallback";
import { UsageLimitsList } from "../components/usage/UsageLimitsHover";
import { useNowSecond } from "../hooks/useNowSecond";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { askMainWindow } from "../settingsWindow/mainWindow";
import {
  asksSomething,
  canPin,
  livePins,
  movePin,
  type TraySession,
  type TrayWorkspace,
  writeTrayPins,
} from "./trayData";
import { readTrayUsage } from "./trayUsage";
import { type TrayView, useTrayView } from "./useTrayView";

const ROW_CLASS_NAME =
  "relative flex w-full cursor-pointer border-b border-sidebar-border text-start text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** From here on it scrolls. */
const MAX_HEIGHT = 620;

const STATUS = {
  approval: msg`Needs your approval`,
  input: msg`Asks a question`,
  beside: msg`Asks and goes on`,
  action: msg`Waits for you`,
  request: msg`Guest's message`,
} satisfies Record<Exclude<TraySession["kind"], "finished">, unknown>;

const openWorkspace = (id: string) =>
  void window.desktopBridge?.openFromTray?.({ kind: "workspace", id });
const closeWindow = () => void window.desktopBridge?.closeTrayWindow?.();

async function openSession({ threadKey, workspaceIds }: TraySession) {
  if (await askMainWindow({ kind: "open-session", threadKey, workspaceIds })) closeWindow();
  else await window.desktopBridge?.openFromTray?.({ kind: "app" });
}

/** The small window at the tray icon. */
export function TrayWindow() {
  const view = useTrayView();
  if (view === null) return null;
  // Each opening starts at the squares again, with nothing typed.
  return <TrayPage key={view.opened} view={view} />;
}

function TrayPage({ view }: { readonly view: TrayView }) {
  const gt = useGT();
  const [page, setPage] = useState<"start" | "workspaces" | "usage">("start");
  const isStart = page === "start";
  const listsAll = page === "workspaces";
  const [head, setHead] = useState<HTMLElement | null>(null);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the native window by the measured page, which also shows it
  useEffect(() => {
    if (head === null || content === null) return;
    const fit = () => {
      const heights = [head, content, foot].map((part) => part?.offsetHeight ?? 0);
      // The border is one pixel above and below.
      const height = heights.reduce((sum, each) => sum + each, 2);
      void window.desktopBridge?.fitTrayWindow?.(Math.min(height, MAX_HEIGHT));
    };
    fit();
    // The list keeps its height while typing narrows it down.
    return listsAll ? undefined : observeResize(content, fit);
  }, [head, content, foot, listsAll]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape closes the window, whatever has the keyboard
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isContextMenuOpen()) return;
      event.preventDefault();
      closeWindow();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  const footButton = (label: string, icon: ReactNode, open: () => void, early = false) => (
    <SharedTooltipTrigger
      label={label}
      side="top"
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={label}
          // What needs the app waits until it runs.
          disabled={!early && !view.running}
          onClick={open}
        />
      }
    >
      {icon}
    </SharedTooltipTrigger>
  );
  return (
    <div className="flex h-dvh flex-col border border-sidebar-border bg-sidebar text-sidebar-foreground select-none">
      <title>{APP_BASE_NAME}</title>
      <header
        ref={setHead}
        className="flex h-10 shrink-0 items-center gap-1 border-b border-sidebar-border ps-3 pe-1.5 text-sm"
      >
        {isStart ? null : (
          <SharedTooltipTrigger
            label={gt`Back`}
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                className="-ms-2"
                aria-label={gt`Back`}
                onClick={() => setPage("start")}
              />
            }
          >
            <ChevronLeftIcon />
          </SharedTooltipTrigger>
        )}
        <h1 className="min-w-0 flex-1 truncate font-semibold">
          {listsAll ? (
            <T>All workspaces</T>
          ) : page === "usage" ? (
            <T>Usage limits</T>
          ) : (
            APP_BASE_NAME
          )}
        </h1>
        {listsAll ? null : (
          <Button
            size="xs"
            variant="ghost"
            disabled={page === "usage" && !view.running}
            onClick={() =>
              void window.desktopBridge?.openFromTray?.({
                kind: page === "usage" ? "usage-limits" : "app",
              })
            }
          >
            <AppWindowIcon />
            <T context="verb, open the app's main window">Open</T>
          </Button>
        )}
      </header>
      <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div ref={setContent}>
          {listsAll ? (
            <AllWorkspaces view={view} />
          ) : page === "usage" ? (
            <TrayUsageLimits />
          ) : (
            <>
              <WorkspaceSquares view={view} onListAll={() => setPage("workspaces")} />
              <Sessions view={view} />
            </>
          )}
        </div>
      </main>
      {isStart ? (
        <footer ref={setFoot} className="flex h-10 shrink-0 items-center gap-1 px-1.5">
          {footButton(gt`Settings`, <SettingsIcon />, () => {
            void window.desktopBridge?.openSettingsWindow?.();
            closeWindow();
          })}
          {footButton(gt`Usage limits`, <ChartNoAxesColumnIcon />, () => setPage("usage"), true)}
        </footer>
      ) : null}
    </div>
  );
}

/** As the usage button in the app shows them, from what the app saved last. */
function TrayUsageLimits() {
  const [usage] = useState(readTrayUsage);
  return <UsageLimitsList {...usage} />;
}

function Band({ children }: { readonly children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex h-7 items-center gap-1.5 border-b border-sidebar-border ps-3 pe-1.5 text-sm",
        SIDEBAR_BAND_TINT_CLASS_NAME,
      )}
    >
      {children}
    </div>
  );
}

const countClassName = "text-xs tabular-nums text-sidebar-muted-foreground";

function useWorkspaceMenu({ workspaces, pins, setPins }: TrayView) {
  const gt = useGT();
  const m = useMessages();
  const live = livePins(pins, workspaces);
  const write = (next: ReadonlyArray<string>) => {
    writeTrayPins(next);
    setPins(next);
  };
  return {
    pins: live,
    move: (id: string, to: string) => write(movePin(live, id, to)),
    show: async (event: MouseEvent<HTMLElement>, { id }: TrayWorkspace) => {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      // The menu key has no place of its own.
      const at =
        event.clientX === 0 && event.clientY === 0
          ? { x: box.left + 8, y: box.top + box.height / 2 }
          : { x: event.clientX, y: event.clientY };
      const place = live.indexOf(id);
      const before = live[place - 1];
      const after = live[place + 1];
      const clicked = await showContextMenuFallback(
        [
          { id: "open", label: gt({ context: "verb, open the workspace" })`Open` },
          ...(place < 0
            ? [
                {
                  id: "pin" as const,
                  label: gt`Pin here`,
                  separatorBefore: true,
                  disabled: !canPin(live),
                  ...(canPin(live) ? {} : { detail: gt`${{ count: TRAY_SQUARES }} are pinned` }),
                },
              ]
            : [
                { id: "unpin" as const, label: gt`Unpin`, separatorBefore: true },
                {
                  id: "left" as const,
                  label: gt`Move forward`,
                  disabled: before === undefined,
                },
                { id: "right" as const, label: gt`Move back`, disabled: after === undefined },
              ]),
        ],
        at,
        undefined,
        m,
      );
      if (clicked === "open") openWorkspace(id);
      else if (clicked === "pin") write([...live, id]);
      else if (clicked === "unpin") write(live.filter((pin) => pin !== id));
      else if (clicked === "left" && before) write(movePin(live, id, before));
      else if (clicked === "right" && after) write(movePin(live, id, after));
    },
  };
}

function WorkspaceTile({
  workspace: { color, letters },
  className,
}: {
  readonly workspace: TrayWorkspace;
  readonly className: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center font-semibold text-white forced-color-adjust-none",
        className,
      )}
      style={{ backgroundColor: color }}
    >
      {letters}
    </span>
  );
}

function WorkspaceSquares({
  view,
  onListAll,
}: {
  readonly view: TrayView;
  readonly onListAll: () => void;
}) {
  const gt = useGT();
  const menu = useWorkspaceMenu(view);
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const { workspaces, running } = view;
  if (workspaces.length === 0) return null;
  const drag = ({ id }: TrayWorkspace) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => {
      event.dataTransfer.effectAllowed = "move";
      setDragged(id);
    },
    onDragOver: (event: DragEvent) => {
      if (dragged === null) return;
      event.preventDefault();
      setTarget(id);
    },
    onDragLeave: () => setTarget(null),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      if (dragged !== null) menu.move(dragged, id);
    },
    onDragEnd: () => {
      setDragged(null);
      setTarget(null);
    },
  });
  return (
    <section aria-label={gt`Workspaces`}>
      <Band>
        <h2 className="flex-1 font-semibold">
          <T>Workspaces</T>
        </h2>
        {workspaces.length > TRAY_SQUARES ? (
          <Button size="xs" variant="ghost-muted" onClick={onListAll}>
            {gt({ context: "button, lists every workspace" })`All ${{ count: workspaces.length }}`}
          </Button>
        ) : null}
      </Band>
      <ul className="grid grid-cols-4 gap-y-1 border-b border-sidebar-border px-1.5 py-2">
        {workspaces.slice(0, TRAY_SQUARES).map((workspace) => {
          const { id, name } = workspace;
          const isPinned = menu.pins.includes(id);
          const waiting = running ? workspace.waiting : 0;
          const finished = running ? workspace.finished : 0;
          const count = waiting || finished;
          return (
            <li key={id} className="min-w-0">
              <SharedTooltipTrigger
                label={
                  waiting > 0
                    ? gt`${{ name }}: ${{ count: waiting }} waiting for you`
                    : finished > 0
                      ? gt`${{ name }}: ${{ count: finished }} finished`
                      : name
                }
                render={
                  <button
                    type="button"
                    {...(isPinned && drag(workspace))}
                    className={cn(
                      "flex w-full cursor-pointer flex-col items-center gap-1 px-1 py-1.5 text-xs text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      target === id &&
                        dragged !== id &&
                        "outline-solid outline-2 -outline-offset-2 outline-sidebar-foreground",
                    )}
                    onClick={() => openWorkspace(id)}
                    onContextMenu={(event) => void menu.show(event, workspace)}
                  />
                }
              >
                <span className="relative">
                  <WorkspaceTile workspace={workspace} className="size-10 text-base" />
                  {count > 0 ? (
                    <span
                      aria-hidden
                      className={cn(
                        "absolute -end-2 -top-2 flex h-4.5 min-w-4.5 items-center justify-center border border-black/80 px-0.5 text-xs font-semibold text-black tabular-nums",
                        waiting > 0 ? "bg-attention" : "bg-success",
                      )}
                    >
                      {count}
                    </span>
                  ) : null}
                </span>
                <span className="flex w-full min-w-0 items-center justify-center gap-0.5">
                  {isPinned ? (
                    <PinIcon aria-label={gt`Pinned`} className="size-3 shrink-0" />
                  ) : null}
                  <span className="truncate" dir="auto">
                    {name}
                  </span>
                </span>
              </SharedTooltipTrigger>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AllWorkspaces({ view }: { readonly view: TrayView }) {
  const gt = useGT();
  const menu = useWorkspaceMenu(view);
  const [typed, setTyped] = useState("");
  const wanted = typed.trim().toLocaleLowerCase();
  const found = view.workspaces.filter(({ name }) => name.toLocaleLowerCase().includes(wanted));
  return (
    <>
      <form
        className="sticky top-0 z-10 border-b border-sidebar-border bg-sidebar p-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (found[0]) openWorkspace(found[0].id);
        }}
      >
        <Input
          autoFocus
          size="sm"
          value={typed}
          placeholder={gt`Type a name`}
          aria-label={gt`Type a name`}
          onChange={(event) => setTyped(event.currentTarget.value)}
        />
      </form>
      {found.length === 0 ? (
        <p className="px-3 py-3 text-sm text-sidebar-muted-foreground">
          <T>No workspace has this name.</T>
        </p>
      ) : (
        <ul>
          {found.map((workspace) => (
            <li key={workspace.id}>
              <button
                type="button"
                className={cn(
                  ROW_CLASS_NAME,
                  "items-center gap-2 px-3 py-1.5 hover:bg-sidebar-row-hover",
                )}
                onClick={() => openWorkspace(workspace.id)}
                onContextMenu={(event) => void menu.show(event, workspace)}
              >
                <WorkspaceTile workspace={workspace} className="size-6 text-xs" />
                <span className="min-w-0 flex-1 truncate" dir="auto">
                  {workspace.name}
                </span>
                {menu.pins.includes(workspace.id) ? (
                  <PinIcon aria-label={gt`Pinned`} className="size-3 shrink-0" />
                ) : null}
                {view.running && workspace.waiting + workspace.finished > 0 ? (
                  <span className="shrink-0 text-xs font-medium">
                    {workspace.waiting > 0
                      ? gt`${{ count: workspace.waiting }} waiting`
                      : gt`${{ count: workspace.finished }} finished`}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Sessions({ view }: { readonly view: TrayView }) {
  const { running, connected, serviceWaitingSince, sessions, workspaces } = view;
  if (serviceWaitingSince !== null) return <ServiceWait since={serviceWaitingSince} />;
  if (!running || !connected) {
    return (
      <Line>{running ? <T>Not connected to a machine.</T> : <T>T3 Code is starting…</T>}</Line>
    );
  }
  if (sessions.length === 0) {
    return (
      <Line>
        <T>Nothing waits for you.</T>
      </Line>
    );
  }
  const parts = [
    { key: "waiting", label: <T>Waiting for you</T>, sessions: sessions.filter(asksSomething) },
    {
      key: "finished",
      label: <T context="sessions whose work is done, a heading">Finished</T>,
      sessions: sessions.filter((session) => !asksSomething(session)),
    },
  ];
  return parts.map(({ key, label, sessions }) =>
    sessions.length === 0 ? null : (
      <section key={key}>
        <Band>
          <h2 className="font-semibold">{label}</h2>
          <span className={countClassName}>{sessions.length}</span>
        </Band>
        <ul>
          {sessions.map((session) => (
            <li key={session.threadKey}>
              <SessionRow
                session={session}
                workspace={workspaces.find(({ id }) => id === session.workspaceIds[0])}
              />
            </li>
          ))}
        </ul>
      </section>
    ),
  );
}

const Line = ({ children }: { readonly children: ReactNode }) => (
  <p className="border-b border-sidebar-border px-3 py-3 text-sm">{children}</p>
);

function ServiceWait({ since }: { readonly since: number }) {
  const gt = useGT();
  const seconds = Math.max(0, Math.round((useNowSecond() - since) / 1_000));
  return (
    <div className="flex items-start gap-2 border-b border-sidebar-border px-3 py-3 text-sm">
      <ClockIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div>
        <p role="status">
          <T>Waiting for the background service…</T>
        </p>
        <p className={countClassName}>
          {seconds === 1 ? gt`1 second` : gt`${{ count: seconds }} seconds`}
        </p>
      </div>
    </div>
  );
}

function SessionRow({
  session,
  workspace,
}: {
  readonly session: TraySession;
  readonly workspace: TrayWorkspace | undefined;
}) {
  const m = useMessages();
  const { kind, title, since } = session;
  const Icon = kind === "finished" ? CheckIcon : NEEDS_YOU_ICONS[kind];
  return (
    <button
      type="button"
      className={cn(
        ROW_CLASS_NAME,
        "items-start gap-2 px-3 py-1.5",
        kind === "finished" ? "hover:bg-sidebar-row-hover" : needsYouSurfaceClassName(false),
      )}
      onClick={() => void openSession(session)}
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          kind === "finished" ? "text-success-foreground" : "text-attention-foreground",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" dir="auto">
          {title}
        </span>
        <span className="flex items-center gap-1.5 text-xs">
          {workspace === undefined ? null : (
            <>
              <span
                aria-hidden
                className="size-2.5 shrink-0 forced-color-adjust-none"
                style={{ backgroundColor: workspace.color }}
              />
              <span className="min-w-0 truncate" dir="auto">
                {workspace.name}
              </span>
            </>
          )}
          <span className="ms-auto shrink-0">
            {[
              kind === "finished" ? null : m(STATUS[kind]),
              since === null ? null : formatCompactRelativeTime(since, m),
            ]
              .filter((part) => part !== null)
              .join(" · ")}
          </span>
        </span>
      </span>
    </button>
  );
}
