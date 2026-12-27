import { useAtomValue } from "@effect/atom-react";
import { canHideHostPressureUntilClear } from "@t3tools/client-runtime/host-pressure-dismissals";
import { desktopDownloadPage } from "@t3tools/shared/cliRelease";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { MAIN_PANE_WINDOW } from "../../chatPaneLayout.logic";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { useWrappedUnopened } from "../../state/wrappedNotice";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { manualUpdateGuidance } from "../desktopUpdate.logic";
import { machineWorkAtom } from "../sidebar/machineWork";
import { HostPressureDetails, useHostPressure } from "../sidebar/SidebarHostPressureWarning";
import {
  needsUser,
  ProviderUpdateDetails,
  usePassedUpdates,
  useProviderUpdateLabel,
} from "../sidebar/SidebarProviderUpdates";
import { UpdateRunDetails } from "../sidebar/SidebarUpdateCapsule";
import { dismissSettledUpdateRunMachines } from "../sidebar/updateEverythingRun";
import { DISMISSED_MANUAL_UPDATE_KEY, useUpdateControl } from "../sidebar/SidebarUpdatePill";
import { Button } from "../ui/button";
import { FrameBarContext, type FrameBarPopup, type Notice } from "./frameBarContext";
import { NoticeRow } from "./NoticeRow";
import {
  addDismissedNotices,
  offlineMatter,
  restoreNotice,
  useDismissedNotices,
  useSeenMatters,
} from "./noticeStore";
import { offlineNoticesAtom } from "./noticeWatch";

type Pressure = NonNullable<ReturnType<typeof useHostPressure>>;

function PressureNotice({
  pressure,
  onDismiss,
}: {
  readonly pressure: Pressure;
  readonly onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <NoticeRow
      kind="trouble"
      onDismiss={onDismiss}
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
  const failingToolMachines = useAtomValue(mcpFailuresByEnvironmentAtom);
  const isWrappedUnopened = useWrappedUnopened();
  const offline = useAtomValue(offlineNoticesAtom);
  const offlineWork = useAtomValue(
    machineWorkAtom(
      environmentIdsKey(
        offline.flatMap(({ machines }) => machines.map(({ environmentId }) => environmentId)),
      ),
    ),
  );
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [dismissedManual, dismissManual] = useLocalStorage(
    DISMISSED_MANUAL_UPDATE_KEY,
    "",
    Schema.String,
  );
  const dismissed = useDismissedNotices();
  const [seen, setSeen] = useSeenMatters();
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

  const isDismissed = (matters: ReadonlyArray<string>) =>
    matters.every((matter) => dismissed.some((notice) => notice.matters.includes(matter)));
  const setPopup = (name: FrameBarPopup, open: boolean) => {
    if (name === "bell") setSeen(notices.flatMap(({ matters }) => matters));
    setOpenPopup((current) => (open ? name : current === name ? null : current));
  };
  const goTo = (to: "/wrapped" | "/settings/tools") => {
    setPopup("bell", false);
    void navigate({ to });
  };

  const all: Array<Notice & { readonly settle: (() => void) | undefined }> = [];
  const keepDismissed = (some: ReadonlyArray<(typeof all)[number]>) =>
    addDismissedNotices(
      some.map(({ kind, title, matters, settle }) => ({
        kind,
        title,
        // One that its own list keeps away may return with the same matter.
        matters: settle === undefined ? matters : [],
      })),
    );
  const dismiss = (some: ReadonlyArray<(typeof all)[number]>) => {
    keepDismissed(some);
    for (const { settle } of some) settle?.();
  };
  const add = (
    { settle, ...notice }: Omit<Notice, "row"> & { readonly settle?: () => void },
    row: (onDismiss: () => void) => ReactNode,
  ) => {
    const added: (typeof all)[number] = { ...notice, settle, row: null };
    all.push({ ...added, row: row(() => dismiss([added])) });
  };

  if (runView !== null) {
    const { failed, run, settled } = runView;
    const title = failed ? gt`An update did not work` : gt`Updating`;
    const kind = failed ? "trouble" : "update";
    const name = String(run.machines[0]?.startedAt ?? run.localVersion ?? "");
    add(
      {
        key: "run",
        kind,
        title,
        matters: [failed ? `run-failed:${name}` : `run:${name}`],
        ...(settled ? { settle: dismissSettledUpdateRunMachines } : {}),
      },
      (onDismiss) => (
        <NoticeRow
          key="run"
          kind={kind}
          title={title}
          detail={failed ? undefined : runLabel}
          onDismiss={onDismiss}
        >
          <UpdateRunDetails view={runView} onRestart={update.onRestart} canDismiss={false} />
        </NoticeRow>
      ),
    );
  } else if (update.isDownloading) {
    const title = gt`Getting an update`;
    add(
      {
        key: "download",
        kind: "update",
        title,
        matters: [`download:${state?.availableVersion ?? ""}`],
      },
      (onDismiss) => (
        <NoticeRow
          key="download"
          kind="update"
          title={title}
          detail={downloading}
          onDismiss={onDismiss}
        />
      ),
    );
  }
  if (providerUpdates.rows.length > 0) {
    const kind = providersFailed ? "trouble" : "update";
    const { rows, updating } = providerUpdates;
    add(
      {
        key: "agents",
        kind,
        title: providerLabel,
        matters: rows.map(({ key, startedAt, dismissKey }) => dismissKey ?? `${key}:${startedAt}`),
        ...(updating ? {} : { settle: () => providerUpdates.dismiss(rows) }),
      },
      (onDismiss) => (
        <NoticeRow key="agents" kind={kind} title={providerLabel} onDismiss={onDismiss}>
          <ProviderUpdateDetails rows={rows} onLeave={() => setPopup("bell", false)} />
        </NoticeRow>
      ),
    );
  }
  for (const { machines, since } of offline) {
    const running = machines.reduce(
      (sum, { environmentId }) => sum + (offlineWork.get(environmentId)?.running ?? 0),
      0,
    );
    const title =
      machines.length === 1
        ? gt`${{ machine: machines[0]!.label }} is offline`
        : gt`No connection to ${{ count: machines.length }} machines`;
    const start = gt`Since ${{
      time: formatDayAwareTimestamp(
        new Date(since).toISOString(),
        timestampFormat,
        undefined,
        undefined,
        m,
      ),
    }}.`;
    const sessions = gt`${plural(
      { count: running },
      {
        one: part`${{ count: running }} session runs there.`,
        other: part`${{ count: running }} sessions run there.`,
      },
    )}`;
    const matters = machines.map(({ environmentId }) => offlineMatter(environmentId));
    const key = matters.join("|");
    add({ key, kind: "offline", title, matters }, (onDismiss) => (
      <NoticeRow
        key={key}
        kind="offline"
        title={title}
        detail={running === 0 ? start : `${start} ${sessions}`}
        onDismiss={onDismiss}
      />
    ));
  }
  if (update.isReady && !providerUpdates.updating) {
    const title =
      update.version === null
        ? gt`Updates are ready`
        : gt`T3 Code ${{ version: update.version }} is ready`;
    add(
      {
        key: "ready",
        kind: "update",
        title,
        matters: [`ready:${update.version ?? update.summary}`],
      },
      (onDismiss) => (
        <NoticeRow
          key="ready"
          kind="update"
          title={title}
          detail={update.summary}
          onDismiss={onDismiss}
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
        />
      ),
    );
  } else if (update.canRetryUpdateCheck && runView === null) {
    const title = gt`Could not check for updates`;
    add(
      {
        key: "check",
        kind: "trouble",
        title,
        matters: [state?.status === "error" ? "check:app" : "check:agents"],
      },
      (onDismiss) => (
        <NoticeRow
          key="check"
          kind="trouble"
          title={title}
          detail={update.checkFailure}
          onDismiss={onDismiss}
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
        />
      ),
    );
  }
  if (manualVersion && state && runView === null && dismissedManual !== manualVersion) {
    const title = gt`Update ${{ version: manualVersion }} available`;
    add(
      {
        key: "manual",
        kind: "update",
        title,
        matters: [`manual:${manualVersion}`],
        settle: () => dismissManual(manualVersion),
      },
      (onDismiss) => (
        <NoticeRow
          key="manual"
          kind="update"
          title={title}
          detail={m(manualUpdateGuidance)}
          onDismiss={onDismiss}
          action={
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                void ensureLocalApi().shell.openExternal(desktopDownloadPage(state.channel))
              }
            >
              <T>Open downloads</T>
            </Button>
          }
        />
      ),
    );
  }
  if (pressure !== null) {
    const notice = {
      key: "pressure",
      kind: "trouble",
      title: pressure.title,
      matters: pressure.strained.map(
        ({ environmentId, kinds }) => `pressure:${environmentId}:${kinds.join("+")}`,
      ),
      settle: () =>
        pressure.hide(canHideHostPressureUntilClear(pressure.strained) ? "untilClear" : "tomorrow"),
    } as const;
    const hide: Pressure["hide"] = (choice) => {
      keepDismissed([{ ...notice, row: null }]);
      pressure.hide(choice);
    };
    add(notice, (onDismiss) => (
      <PressureNotice key="pressure" pressure={{ ...pressure, hide }} onDismiss={onDismiss} />
    ));
  }
  if (failingToolMachines.length > 0) {
    const title = gt`A tool server (MCP) does not work`;
    add(
      {
        key: "tools",
        kind: "tools",
        title,
        matters: failingToolMachines.map(({ environmentId }) => `tools:${environmentId}`),
      },
      (onDismiss) => (
        <NoticeRow
          key="tools"
          kind="tools"
          title={title}
          onDismiss={onDismiss}
          action={
            <Button size="xs" variant="outline" onClick={() => goTo("/settings/tools")}>
              <T>Show</T>
            </Button>
          }
        />
      ),
    );
  }
  if (isWrappedUnopened) {
    const title = gt`Your 2026 in T3 Code`;
    add({ key: "wrapped", kind: "gift", title, matters: ["wrapped:2026"] }, (onDismiss) => (
      <NoticeRow
        key="wrapped"
        kind="gift"
        title={title}
        onDismiss={onDismiss}
        action={
          <Button size="xs" variant="outline" onClick={() => goTo("/wrapped")}>
            <T>Open</T>
          </Button>
        }
      />
    ));
  }
  const notices = all.filter(({ matters }) => !isDismissed(matters));
  const showStatus = () => {
    const shown = all.find(({ key }) => key === "run" || key === "agents" || key === "download");
    if (shown && isDismissed(shown.matters)) restoreNotice(shown.matters);
    setPopup("bell", true);
  };

  return (
    <FrameBarContext
      value={{
        windowId,
        update,
        notices,
        dismissed: dismissed.map((notice) => ({
          notice,
          restore: all.some(
            ({ matters }) =>
              isDismissed(matters) && matters.some((matter) => notice.matters.includes(matter)),
          )
            ? () => restoreNotice(notice.matters)
            : null,
        })),
        dismissAll: () => dismiss(all.filter(({ matters }) => !isDismissed(matters))),
        fresh: notices.filter(({ matters }) => matters.some((matter) => !seen.includes(matter)))
          .length,
        status:
          runView !== null && runLabel !== null
            ? {
                label: runLabel,
                failed: runView.tone === "failed",
                onLater: runView.action === "later" ? runView.runAction : null,
                show: showStatus,
              }
            : providerUpdates.rows.length > 0
              ? {
                  label: providerLabel,
                  failed: providersFailed,
                  onLater: null,
                  show: showStatus,
                }
              : update.isDownloading
                ? { label: downloading, failed: false, onLater: null, show: showStatus }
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
