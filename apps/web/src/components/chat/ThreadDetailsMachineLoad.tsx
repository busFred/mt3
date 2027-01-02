import { useAtomValue } from "@effect/atom-react";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "@t3tools/client-runtime/host-storage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type HostPressureLevel,
  type HostResourcesSnapshot,
  worstHostPressureLevel,
} from "@t3tools/contracts/resourceTelemetry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, plural, part } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { use, useState, useSyncExternalStore } from "react";

import { cn } from "../../lib/utils";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { useEnvironment } from "../../state/environments";
import { ToolbarMenuContext } from "../ToolbarOverflow";
import { Button } from "../ui/button";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuItemDetail, MenuItemLabel } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { HiddenThreadContext } from "./backgroundThread";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const IDLE_HOST_RESOURCES_ATOM = Atom.make(
  AsyncResult.initial<HostResourcesSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:machine-load:idle"));

/** Whether the window that shows this part is seen, which can be another one than the page's own. */
function useWindowVisible(): boolean {
  const { document: doc } = useOwnerWindow();
  const subscribe = (onChange: () => void) => {
    doc.addEventListener("visibilitychange", onChange);
    return () => doc.removeEventListener("visibilitychange", onChange);
  };
  return useSyncExternalStore(
    subscribe,
    () => doc.visibilityState !== "hidden",
    () => true,
  );
}

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

function DiskTooltip({
  storage,
  diskPressure,
  pressureFreeBytes,
}: {
  readonly storage: HostStorageSummary;
  readonly diskPressure: HostPressureLevel | undefined;
  readonly pressureFreeBytes: number | null | undefined;
}) {
  const gt = useGT();
  const primaryFree = formatBytes(storage.primary.freeBytes);
  const primaryTotal = formatBytes(storage.primary.totalBytes);
  const diskCount = storage.disks.length;
  const hasWarning = diskPressure === "severe" || diskPressure === "elevated";
  const warningFreeBytes =
    storage.primarySource === "t3"
      ? pressureFreeBytes != null
        ? Math.min(storage.primary.freeBytes, pressureFreeBytes)
        : storage.primary.freeBytes
      : (pressureFreeBytes ?? null);
  const warningFree = warningFreeBytes === null ? null : formatBytes(warningFreeBytes);
  const singleDiskMatchesGauge =
    diskCount === 1 &&
    (storage.primarySource === "disks" ||
      (storage.disks[0]!.totalBytes === storage.primary.totalBytes &&
        storage.disks[0]!.freeBytes === storage.primary.freeBytes));
  const showDiskBreakdown = diskCount > 1 || (diskCount === 1 && !singleDiskMatchesGauge);

  let summaryHeadline: string;
  let summaryDetail: string;
  if (diskCount > 1 && storage.combined !== null) {
    const totalUsed = formatBytes(storage.combined.usedBytes);
    const totalCapacity = formatBytes(storage.combined.totalBytes);
    const totalFree = formatBytes(storage.combined.freeBytes);
    summaryHeadline = gt`${{ free: totalFree }} free across ${plural(
      { count: diskCount },
      {
        one: part`${{ count: diskCount }} disk`,
        other: part`${{ count: diskCount }} disks`,
      },
    )}`;
    summaryDetail = gt`${{ used: totalUsed }} / ${{ total: totalCapacity }} used (${{ percent: storage.combined.usedPercent }}%)`;
  } else if (singleDiskMatchesGauge) {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used · 1 disk · ${{ name: storage.disks[0]!.displayName }}`;
  } else {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used`;
  }

  return (
    <>
      {diskPressure === "severe" ? (
        <>
          <span className="text-error-foreground">
            {warningFree !== null
              ? gt`Almost out of disk space · ${{ free: warningFree }} free`
              : gt`Almost out of disk space`}
          </span>
          <span className="text-muted-foreground">
            {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
          </span>
        </>
      ) : diskPressure === "elevated" ? (
        <span className="text-warning-foreground">
          {warningFree !== null
            ? gt`Running low on disk space · ${{ free: warningFree }} free`
            : gt`Running low on disk space`}
        </span>
      ) : null}
      <div
        className={
          hasWarning
            ? "mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5"
            : "flex flex-col gap-0.5"
        }
      >
        <span className="text-foreground">{summaryHeadline}</span>
        <span className="text-muted-foreground">{summaryDetail}</span>
      </div>
      {showDiskBreakdown ? (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          {storage.disks.map((disk) => (
            <div key={disk.mount} className="col-span-3 grid grid-cols-subgrid items-baseline">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span
                  dir={disk.displayName === disk.mount ? "ltr" : "auto"}
                  className="truncate text-foreground"
                >
                  {disk.displayName}
                </span>
                {disk.isT3Storage ? (
                  <span className="shrink-0 text-3xs text-muted-foreground">T3</span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-end text-foreground/80">
                {`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              </span>
              <span className="whitespace-nowrap text-end text-muted-foreground">
                {`${disk.usedPercent}%`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** The load of a machine, read only while `isShown`. A sample is null until a current one is there. */
function useMachineLoad(environmentId: EnvironmentId, isShown: boolean) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const isWindowVisible = useWindowVisible();
  const pollingActive = isShown && !hiddenThread && isWindowVisible;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveHostResources({ environmentId, input: {} })
      : IDLE_HOST_RESOURCES_ATOM,
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    connected ? pressures.get(environmentId) : undefined,
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  const snapshot = connected && sample !== staleSample ? sample : null;
  const storage = snapshot === null ? null : summarizeHostStorage(snapshot);
  const unavailable = gt`Unavailable`;
  const isReading = connected && snapshot === null && result._tag !== "Failure";
  const unread = isReading ? "…" : unavailable;
  const cpuFill =
    snapshot === null || snapshot.cpuUtilization === null
      ? null
      : percentOf(snapshot.cpuUtilization);
  const usedMemory =
    snapshot === null ? 0 : snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const ioTone = toneOf(pressure?.io);
  return {
    connected,
    pressure,
    snapshot,
    storage,
    cpu: {
      label: gt({ context: "machine load row label" })`CPU`,
      fill: cpuFill,
      value: snapshot === null ? unread : cpuFill === null ? unavailable : `${cpuFill}%`,
      tone: toneOf(pressure?.cpu),
    },
    memory: {
      label: gt({ context: "machine load row label" })`Memory`,
      fill:
        snapshot !== null && snapshot.totalMemoryBytes > 0
          ? percentOf(usedMemory / snapshot.totalMemoryBytes)
          : null,
      value:
        snapshot === null
          ? unread
          : `${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`,
      tone: toneOf(pressure?.memory),
    },
    disk: {
      label: gt({ context: "machine load row label" })`Disk`,
      fill: storage?.primary.usedPercent ?? null,
      value:
        snapshot === null
          ? unread
          : storage
            ? `${formatBytes(storage.primary.usedBytes)} / ${formatBytes(storage.primary.totalBytes)}`
            : unavailable,
      tone: toneOf(pressure?.disk),
    },
    /** Null while nothing waits for the disk. */
    io:
      ioTone === null
        ? null
        : {
            label: gt({ context: "machine load row label" })`Disk I/O`,
            fill: null,
            value:
              ioTone === "error"
                ? gt({ context: "disk I/O wait time" })`High wait time`
                : gt({ context: "disk I/O wait time" })`Elevated wait time`,
            tone: ioTone,
          },
  };
}

/** CPU, memory and disk on the machine the thread runs on, colored by whether work there stalls. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const { pressure, snapshot, storage, cpu, memory, disk, io } = useMachineLoad(
    environmentId,
    true,
  );
  if (snapshot === null) return null;
  const ioDetail = gt`Some tasks are waiting for disk reads or writes.`;
  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          {...cpu}
          muted
          tooltip={
            <span className="text-foreground">
              {cpu.tone === null
                ? gt`${plural(
                    { count: snapshot.cpuCount },
                    {
                      one: part`${{ count: snapshot.cpuCount }} CPU`,
                      other: part`${{ count: snapshot.cpuCount }} CPUs`,
                    },
                  )}`
                : gt`Some tasks are waiting for a free CPU.`}
            </span>
          }
        />
        <UsageRow
          {...memory}
          muted
          tooltip={
            <span className="text-foreground">
              {pressure?.memory === undefined || pressure.memory === "none"
                ? gt`${{ available: formatBytes(snapshot.availableMemoryBytes) }} available`
                : gt`Agents keep waiting while the system frees up memory.`}
            </span>
          }
        />
        {storage !== null ? (
          <UsageRow
            {...disk}
            muted
            ariaValue={gt`${{ used: formatBytes(storage.primary.usedBytes) }} of ${{ total: formatBytes(storage.primary.totalBytes) }} used, ${{ free: formatBytes(storage.primary.freeBytes) }} free`}
            tooltip={
              <DiskTooltip
                storage={storage}
                diskPressure={pressure?.disk}
                pressureFreeBytes={pressure?.diskFreeBytes}
              />
            }
          />
        ) : null}
        {io !== null ? <UsageRow {...io} description={[ioDetail]} tooltip={ioDetail} /> : null}
      </div>
    </ThreadDetailsSection>
  );
}

const LEVEL_MARK_CLASS_NAME = {
  severe: "bg-red-700 text-white",
  elevated: "bg-amber-700 text-white",
  none: null,
} satisfies Record<HostPressureLevel, string | null>;

function LoadValue({ value, tone }: { readonly value: string; readonly tone: UsageTone }) {
  return (
    <span
      className={cn(
        tone === "error" && "text-error-foreground",
        tone === "warning" && "text-warning-foreground",
      )}
    >
      {value}
    </span>
  );
}

/** The load of the chat's machine as one button, whose hint has the numbers. */
export function MachineLoadButton({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const inMenu = use(ToolbarMenuContext) !== null;
  const [open, setOpen] = useState(false);
  // The hint comes after a rest of the pointer, by which time the numbers are there.
  const [isPointed, setIsPointed] = useState(false);
  const { connected, pressure, cpu, memory, disk, io } = useMachineLoad(
    environmentId,
    inMenu || open || isPointed,
  );
  const machineName = useEnvironment(environmentId)?.label;
  const label = gt`Machine load`;
  const meters = [cpu, memory, disk, ...(io === null ? [] : [io])];
  if (inMenu) {
    return (
      <MenuGroup>
        <MenuGroupLabel>{label}</MenuGroupLabel>
        {meters.map((meter) => (
          <MenuItem key={meter.label} closeOnClick={false}>
            <MenuItemLabel>{meter.label}</MenuItemLabel>
            <MenuItemDetail>
              <LoadValue {...meter} />
            </MenuItemDetail>
          </MenuItem>
        ))}
      </MenuGroup>
    );
  }
  const level = pressure === undefined ? "none" : worstHostPressureLevel(pressure);
  return (
    <Tooltip
      open={open}
      onOpenChange={(isOpen) => {
        setOpen(isOpen);
        // Closed by a key or a click, it stays so until the pointer comes back.
        if (!isOpen) setIsPointed(false);
      }}
    >
      <TooltipTrigger
        closeOnClick={false}
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            data-toolbar-control=""
            // A finger rests on nothing, so a tap shows the hint as well.
            onClick={() => setOpen(true)}
            onPointerEnter={() => setIsPointed(true)}
            onPointerLeave={() => setIsPointed(false)}
          />
        }
        aria-label={label}
      >
        <span
          data-level={level}
          className={cn(
            "flex size-5 items-center justify-center rounded-(--control-radius)",
            level !== "none" && "forced-colors:outline",
            LEVEL_MARK_CLASS_NAME[level],
          )}
        >
          <GaugeIcon className={cn("size-3.5", level !== "none" && "text-white")} />
        </span>
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        <div className="flex flex-col gap-0.5 tabular-nums">
          {machineName ? <span className="font-medium">{machineName}</span> : null}
          {connected ? (
            meters.map((meter) => (
              <span key={meter.label}>
                {meter.label}: <LoadValue {...meter} />
              </span>
            ))
          ) : (
            <span>{gt`Unavailable`}</span>
          )}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
