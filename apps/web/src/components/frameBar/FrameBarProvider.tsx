import { useAtomValue } from "@effect/atom-react";
import { desktopDownloadPage } from "@t3tools/shared/cliRelease";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowUpCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GiftIcon,
  type LucideIcon,
  PlugIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { MAIN_PANE_WINDOW } from "../../chatPaneLayout.logic";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { ensureLocalApi } from "../../localApi";
import { hasMcpFailuresAtom } from "../../state/presentation";
import { useWrappedUnopened } from "../../state/wrappedNotice";
import { manualUpdateGuidance } from "../desktopUpdate.logic";
import { HostPressureDetails, useHostPressure } from "../sidebar/SidebarHostPressureWarning";
import {
  needsUser,
  ProviderUpdateDetails,
  usePassedUpdates,
  useProviderUpdateLabel,
} from "../sidebar/SidebarProviderUpdates";
import { UpdateRunDetails } from "../sidebar/SidebarUpdateCapsule";
import { DISMISSED_MANUAL_UPDATE_KEY, useUpdateControl } from "../sidebar/SidebarUpdatePill";
import { Button } from "../ui/button";
import { FrameBarContext, type FrameBarPopup } from "./frameBarContext";

const SEEN_KEY = "t3code:seen-notices";
const SeenNotices = Schema.Array(Schema.String);
const NOTHING_SEEN: typeof SeenNotices.Type = [];

function NoticeRow({
  icon: Icon,
  title,
  detail,
  action,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5 border-t border-border px-3 py-2.5 first:border-t-0">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium wrap-anywhere">{title}</p>
        {detail ? (
          <p className="mt-0.5 text-xs whitespace-pre-line text-muted-foreground wrap-anywhere">
            {detail}
          </p>
        ) : null}
        {children ? <div className="mt-1.5">{children}</div> : null}
      </div>
      {action}
    </li>
  );
}

function PressureNotice({
  pressure,
}: {
  readonly pressure: NonNullable<ReturnType<typeof useHostPressure>>;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <NoticeRow
      icon={TriangleAlertIcon}
      title={
        <button
          type="button"
          aria-expanded={open}
          data-host-pressure={pressure.strained.map((entry) => entry.environmentId).join(" ")}
          className="flex w-full cursor-pointer items-start gap-1 text-start outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset"
          onClick={() => setOpen(!open)}
        >
          <Chevron aria-hidden className="mt-0.5 size-4 shrink-0 rtl:-scale-x-100" />
          <span className="min-w-0 flex-1">{pressure.title}</span>
        </button>
      }
    >
      {open ? <HostPressureDetails pressure={pressure} /> : null}
    </NoticeRow>
  );
}

/** What the buttons of one window's bar show, whether they stand below its session list or not. */
export function FrameBarProvider({
  windowId,
  children,
}: {
  readonly windowId: number;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const isMain = windowId === MAIN_PANE_WINDOW;
  const update = useUpdateControl(gt`The bell below the session list shows how far it is.`, isMain);
  const { runView, providerUpdates, state, manualVersion } = update;
  const pressure = useHostPressure();
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const [dismissedManual, dismissManual] = useLocalStorage(
    DISMISSED_MANUAL_UPDATE_KEY,
    "",
    Schema.String,
  );
  const [seen, setSeen] = useLocalStorage(SEEN_KEY, NOTHING_SEEN, SeenNotices);
  const [popup, setOpenPopup] = useState<FrameBarPopup | null>(null);
  usePassedUpdates(providerUpdates, popup !== "bell");
  const providerLabel = useProviderUpdateLabel(providerUpdates);
  const providersFailed = !providerUpdates.updating && providerUpdates.rows.some(needsUser);
  const downloading =
    state?.downloadPercent == null
      ? gt`Downloading`
      : gt`Downloading ${{ percent: Math.floor(state.downloadPercent) }}%`;
  const runLabel =
    runView === null
      ? null
      : runView.slow
        ? `${runView.label} ${runView.slow.status} ${runView.slow.elapsed}`
        : runView.label;

  const setPopup = (name: FrameBarPopup, open: boolean) => {
    if (name === "bell") setSeen(notices.map(({ key }) => key));
    setOpenPopup((current) => (open ? name : current === name ? null : current));
  };
  const goTo = (to: "/wrapped" | "/settings/tools") => {
    setPopup("bell", false);
    void navigate({ to });
  };

  const notices: Array<{ key: string; failed?: boolean; row: ReactNode }> = [];
  const add = (key: string, row: ReactNode, failed = false) =>
    void notices.push({ key, row, failed });

  if (runView !== null) {
    const { failed, run } = runView;
    add(
      `run:${run.machines[0]?.startedAt ?? run.localVersion ?? ""}`,
      <NoticeRow
        key="run"
        icon={failed ? TriangleAlertIcon : ArrowUpCircleIcon}
        title={failed ? gt`An update did not work` : gt`Updating`}
        detail={failed ? undefined : runLabel}
      >
        <UpdateRunDetails view={runView} onRestart={update.onRestart} />
      </NoticeRow>,
      failed,
    );
  } else if (update.isDownloading) {
    add(
      "download",
      <NoticeRow
        key="download"
        icon={ArrowUpCircleIcon}
        title={gt`Getting an update`}
        detail={downloading}
      />,
    );
  }
  if (providerUpdates.rows.length > 0) {
    add(
      `agents:${providerUpdates.rows.map(({ key }) => key).join("|")}`,
      <NoticeRow
        key="agents"
        icon={providersFailed ? TriangleAlertIcon : ArrowUpCircleIcon}
        title={providerLabel}
      >
        <ProviderUpdateDetails {...providerUpdates} onLeave={() => setPopup("bell", false)} />
      </NoticeRow>,
      providersFailed,
    );
  }
  if (update.isReady && !providerUpdates.updating) {
    add(
      `ready:${update.version ?? update.summary}`,
      <NoticeRow
        key="ready"
        icon={ArrowUpCircleIcon}
        title={
          update.version === null
            ? gt`Updates are ready`
            : gt`T3 Code ${{ version: update.version }} is ready`
        }
        detail={update.summary}
        action={
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setPopup("bell", false);
              update.chooseUpdates();
            }}
          >
            <T>Update…</T>
          </Button>
        }
      />,
    );
  } else if (update.canRetryUpdateCheck && runView === null) {
    add(
      `check:${update.checkFailure}`,
      <NoticeRow
        key="check"
        icon={TriangleAlertIcon}
        title={gt`Could not check for updates`}
        detail={update.checkFailure}
        action={
          <Button
            size="xs"
            variant="outline"
            disabled={update.isInteractionDisabled}
            onClick={() => void update.handleAction()}
          >
            <T>Try again</T>
          </Button>
        }
      />,
    );
  }
  if (manualVersion && state && runView === null && dismissedManual !== manualVersion) {
    add(
      `manual:${manualVersion}`,
      <NoticeRow
        key="manual"
        icon={ArrowUpCircleIcon}
        title={gt`Update ${{ version: manualVersion }} available`}
        detail={m(manualUpdateGuidance)}
      >
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" onClick={() => dismissManual(manualVersion)}>
            <T>Dismiss</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void ensureLocalApi().shell.openExternal(desktopDownloadPage(state.channel))
            }
          >
            <T>Open downloads</T>
          </Button>
        </div>
      </NoticeRow>,
    );
  }
  if (pressure !== null) {
    add(
      `pressure:${pressure.strained
        .map(({ environmentId, kinds }) => `${environmentId}:${kinds.join("+")}`)
        .join("|")}`,
      <PressureNotice key="pressure" pressure={pressure} />,
    );
  }
  if (hasMcpFailures) {
    add(
      "tools",
      <NoticeRow
        key="tools"
        icon={PlugIcon}
        title={gt`A tool server (MCP) does not work`}
        action={
          <Button size="xs" variant="outline" onClick={() => goTo("/settings/tools")}>
            <T>Show</T>
          </Button>
        }
      />,
    );
  }
  if (isWrappedUnopened) {
    add(
      "wrapped:2026",
      <NoticeRow
        key="wrapped"
        icon={GiftIcon}
        title={gt`Your 2026 in T3 Code`}
        action={
          <Button size="xs" variant="outline" onClick={() => goTo("/wrapped")}>
            <T>Open</T>
          </Button>
        }
      />,
    );
  }

  return (
    <FrameBarContext
      value={{
        windowId,
        update,
        notices,
        fresh: notices.filter(({ key, failed }) => failed || !seen.includes(key)).length,
        status:
          runView !== null && runLabel !== null
            ? {
                label: runLabel,
                failed: runView.tone === "failed",
                onLater: runView.action === "later" ? runView.runAction : null,
              }
            : providerUpdates.rows.length > 0
              ? { label: providerLabel, failed: providersFailed, onLater: null }
              : update.isDownloading
                ? { label: downloading, failed: false, onLater: null }
                : null,
        popup,
        setPopup,
      }}
    >
      {children}
      {update.confirmDialog}
    </FrameBarContext>
  );
}
