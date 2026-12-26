import { useAtomValue } from "@effect/atom-react";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import { MAX_ACCOUNT_NAME_LENGTH } from "@t3tools/shared/accountNames";
import { usageLimitDisplayPercent, type LimitAccount } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages } from "gt-react";
import { PencilIcon } from "lucide-react";
import { type MouseEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { providerClients } from "~/components/settings/providerDriverMeta";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "~/components/ui/preview-card";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { barColor } from "~/components/usage/UsageLimits";
import { EvenPaceMark } from "~/components/usage/EvenPaceMark";
import { AccountChip } from "~/components/usage/UsageLimitsPooled";
import { useClientSettings, usePrimarySettings } from "~/hooks/useSettings";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { readLocalApi } from "~/localApi";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { environmentPresentations } from "~/state/presentation";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import { AccountResets } from "./AccountResets";
import { renameAccount } from "./renameAccount";
import { keepsItsName } from "./renameAccount.logic";
import type { LimitCell, LimitGroup, LimitLine } from "./limitGroups";
import { interfaceFontSize } from "~/appearanceFonts";

/** A bar alone in its line is as long as one of two: at most half of the room. */
const FEWEST_TRACKS = 2;
/** From here on the number is red. */
const LOW_PERCENT = 10;
/** The least room of a limit: its number, a short bar and the time to its reset. */
const CELL_WIDTH = 126;
/** The padding of a line, on both sides. */
const LINE_PADDING = 16;
const GAP = 8;

/** The names' part, the same in every group, so that the first bars start under each other. */
const nameWidth = (width: number, scale: number) =>
  Math.max(width * 0.24, Math.min(208 * scale, width * 0.34));

/** Every account's usage limits, one line each: the limits window and Usage → Limits. */
export function LimitsTable({
  groups,
  now,
  headingEnd,
}: {
  readonly groups: readonly LimitGroup[];
  readonly now: number;
  /** What stands after a provider's name. */
  readonly headingEnd?: (group: LimitGroup) => ReactNode;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(Infinity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the table before paint and again when its place gets another width
  useLayoutEffect(() => {
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    return observeResize(box, measure);
  }, [box]);
  return (
    <div ref={setBox}>
      {groups.map((group) => (
        <Group
          key={group.key}
          group={group}
          width={width}
          showUsed={showUsed}
          now={now}
          headingEnd={headingEnd?.(group)}
        />
      ))}
    </div>
  );
}

function Group({
  group,
  width,
  showUsed,
  now,
  headingEnd,
}: {
  readonly group: LimitGroup;
  readonly width: number;
  readonly showUsed: boolean;
  readonly now: number;
  readonly headingEnd: ReactNode;
}) {
  // The columns grow with the size of the interface's text.
  const scale = useClientSettings(interfaceFontSize) / 16;
  const tracks = Math.max(FEWEST_TRACKS, group.heads.length);
  const names = nameWidth(width, scale);
  const wide = width - LINE_PADDING - names >= tracks * (CELL_WIDTH * scale + GAP);
  const grid = wide
    ? { gridTemplateColumns: `${names}px repeat(${tracks}, minmax(0, 1fr))` }
    : undefined;
  const families = familySpans(group.heads);
  return (
    <section aria-label={group.label}>
      <div
        className="grid items-baseline gap-x-2 border-b border-border px-2 pt-4 pb-1.5"
        style={grid}
      >
        {wide && families.length > 0 ? (
          <>
            <span />
            {families.map(({ family, start, count }) => (
              <span
                key={start}
                aria-hidden
                className="truncate text-xs font-semibold"
                style={{ gridColumn: `span ${count}` }}
              >
                {family}
              </span>
            ))}
          </>
        ) : null}
        <div className="col-start-1 flex min-w-0 items-center gap-1">
          <h2 className="truncate text-sm font-semibold">{group.label}</h2>
          {headingEnd}
        </div>
        {wide
          ? group.heads.map(({ label }, index) => (
              <span
                // oxlint-disable-next-line react/no-array-index-key -- two limits can have one name; their order is their identity here
                key={index}
                aria-hidden
                className="truncate text-xs text-muted-foreground"
              >
                {label}
              </span>
            ))
          : null}
      </div>
      <ul>
        {group.lines.map((line) => (
          <li
            key={line.key}
            className={cn(
              "border-t border-border/60 px-2 first:border-t-0",
              wide ? "grid min-h-8 items-center gap-x-2" : "py-1.5",
            )}
            style={grid}
          >
            <AccountName line={line} now={now} />
            {wide
              ? line.cells.map((cell, index) => (
                  <Cell
                    key={cell.key}
                    {...{ cell, line, group, showUsed, now }}
                    family={group.heads[index]?.family}
                  />
                ))
              : (families.length > 0
                  ? families
                  : [{ family: undefined, start: 0, count: line.cells.length }]
                ).map(({ family, start, count }) => (
                  <div key={start}>
                    {family === undefined ? null : (
                      <p className="pt-1 text-xs font-semibold">{family}</p>
                    )}
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-x-5">
                      {line.cells.slice(start, start + count).map((cell) => (
                        <Cell
                          key={cell.key}
                          {...{ cell, line, group, showUsed, now, family }}
                          labeled
                        />
                      ))}
                    </div>
                  </div>
                ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The heads that stand under one name of a family, in their order. */
function familySpans(heads: LimitGroup["heads"]) {
  const spans: Array<{ family: string | undefined; start: number; count: number }> = [];
  for (const [start, { family }] of heads.entries()) {
    const last = spans.at(-1);
    if (last && last.family === family) last.count += 1;
    else spans.push({ family, start, count: 1 });
  }
  return spans.some(({ family }) => family !== undefined) ? spans : [];
}

function AccountName({ line, now }: { readonly line: LimitLine; readonly now: number }) {
  const gt = useGT();
  const { account, name, detail, rename } = line;
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  if (editing && rename) {
    return (
      <Input
        size="sm"
        autoFocus
        dir="auto"
        spellCheck={false}
        maxLength={MAX_ACCOUNT_NAME_LENGTH}
        defaultValue={rename.named}
        placeholder={rename.standard}
        aria-label={gt`Name of ${{ account: rename.standard }}`}
        className="min-w-0"
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") event.currentTarget.value = rename.named;
          else if (event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
          requestAnimationFrame(() => trigger.current?.focus());
        }}
        onBlur={(event) => {
          setEditing(false);
          const next = event.currentTarget.value.trim();
          if (next !== rename.named) void renameAccount(rename, next);
        }}
      />
    );
  }
  const text = (
    <>
      {name === null ? null : <span className="truncate">{name}</span>}
      {name === null && account?.email ? (
        <>
          <AccountChip email={account.email} />
          <span className="truncate text-xs">{account.email}</span>
        </>
      ) : null}
      {detail === undefined ? null : (
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      )}
    </>
  );
  if (!rename && !account)
    return <span className="flex min-w-0 items-baseline gap-1.5 text-sm">{text}</span>;
  const openMenu = async (event: MouseEvent) => {
    event.preventDefault();
    const clicked = await readLocalApi()?.contextMenu.show(
      [{ id: "rename", label: gt`Rename…` }],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked === "rename") setEditing(true);
  };
  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      onContextMenu={rename ? (event) => void openMenu(event) : undefined}
    >
      <PreviewCard>
        <PreviewCardTrigger
          delay={250}
          render={
            <button
              ref={trigger}
              type="button"
              className="flex max-w-full min-w-0 cursor-default items-center gap-1.5 rounded-sm text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          {text}
        </PreviewCardTrigger>
        <PreviewCardPopup side="bottom">
          {account ? (
            <AccountCard account={account} />
          ) : (
            <p className="px-3 py-2 text-xs">{rename?.standard}</p>
          )}
        </PreviewCardPopup>
      </PreviewCard>
      {rename ? (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label={gt`Rename ${{ account: rename.named || rename.standard }}`}
          onClick={() => setEditing(true)}
        >
          <PencilIcon aria-hidden className="size-3" />
        </Button>
      ) : null}
      {account?.redeem ? (
        <AccountResets account={account} redeemAt={account.redeem} now={now} />
      ) : null}
    </span>
  );
}

function AccountCard({ account }: { readonly account: LimitAccount }) {
  const gt = useGT();
  const machines = account.environments.map(({ label }) => label).join(", ");
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const unchangeable = (account.naming?.instances ?? []).flatMap(
    ({ environmentId, instanceId }) => {
      const machine = presentations.get(environmentId);
      return machine?.serverConfig && keepsItsName(machine.serverConfig, instanceId)
        ? [machine.entry.target.label]
        : [];
    },
  );
  return (
    <div className="flex max-w-xs flex-col items-start gap-1 px-3 py-2 text-xs">
      <p className="text-sm font-medium">
        {account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver}
      </p>
      {(account.email ?? account.hubName) ? (
        <p className="break-all">{account.email ?? account.hubName}</p>
      ) : null}
      {account.plan ? <p className="text-muted-foreground">{account.plan}</p> : null}
      <p className="text-muted-foreground empty:hidden">{machines || account.sourceLabel}</p>
      {unchangeable.length === 0 ? null : (
        <p className="text-muted-foreground">
          {gt`T3 Code is too old to rename it on: ${{ machines: unchangeable.join(", ") }}. It keeps its name there.`}
        </p>
      )}
    </div>
  );
}

function Cell({
  cell: { label, remaining, resetsAt, evenPace, reason },
  line,
  group,
  showUsed,
  now,
  family,
  labeled = false,
}: {
  readonly cell: LimitCell;
  readonly line: LimitLine;
  readonly group: LimitGroup;
  readonly showUsed: boolean;
  readonly now: number;
  readonly family: string | undefined;
  /** Names the limit in the line, where there are no column heads. */
  readonly labeled?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const caption = (
    <span className={labeled ? "w-24 shrink-0 truncate text-xs text-muted-foreground" : "sr-only"}>
      {labeled || family === undefined ? label : `${family}, ${label}`}
    </span>
  );
  if (remaining === null) {
    return (
      <div className="flex min-h-6 min-w-0 items-center gap-1.5">
        {caption}
        <SharedTooltipTrigger
          render={
            <span
              tabIndex={0}
              className="w-10 rounded-sm text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
          label={reason}
        >
          <span aria-hidden>–</span>
          <span className="sr-only">{reason}</span>
        </SharedTooltipTrigger>
      </div>
    );
  }
  const shown = usageLimitDisplayPercent(remaining, showUsed);
  const resetsIn = Date.parse(resetsAt ?? "") - now;
  const color =
    normalizeProviderAccentColor(line.account?.accentColor) ??
    (group.driver === undefined ? "var(--primary)" : barColor(group.driver));
  const isLow = remaining < LOW_PERCENT;
  const resets = Number.isFinite(resetsIn)
    ? gt`Resets in ${{ duration: formatDuration(resetsIn, m) }}.`
    : null;
  const mark = evenPace == null ? null : usageLimitDisplayPercent(evenPace, showUsed);
  const pace =
    mark === null
      ? null
      : showUsed
        ? gt`At an even pace: ${{ percent: mark }}% used.`
        : gt`At an even pace: ${{ percent: mark }}% left.`;
  const hint = [pace, resets].filter((part) => part !== null).join(" ");
  return (
    <div className="flex min-h-6 min-w-0 items-center gap-2 tabular-nums">
      {caption}
      <span
        className={cn(
          "w-10 shrink-0 text-end text-sm font-semibold",
          isLow && "text-error-foreground",
        )}
      >
        {shown}%
      </span>
      <SharedTooltipTrigger
        render={
          <span
            {...(hint === "" ? {} : { role: "img", "aria-label": hint, tabIndex: 0 })}
            className="flex h-6 min-w-4 flex-1 items-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
        label={hint}
        disabled={hint === ""}
      >
        <span className="relative h-2.5 w-full">
          <span className="block h-full overflow-hidden rounded-full bg-foreground/12 forced-colors:outline">
            <span
              className="block h-full opacity-65 forced-colors:bg-[Highlight]! forced-colors:opacity-100"
              style={{ width: `${shown}%`, backgroundColor: color }}
            />
          </span>
          {mark === null ? null : <EvenPaceMark percent={mark} />}
        </span>
      </SharedTooltipTrigger>
      {resetsAt === undefined || !Number.isFinite(resetsIn) ? (
        <span className="w-13.5 shrink-0" />
      ) : (
        <SharedTooltipTrigger
          render={
            <span
              className={cn(
                "w-13.5 shrink-0 text-xs whitespace-nowrap",
                remaining === 0 ? "text-error-foreground" : "text-muted-foreground",
              )}
            />
          }
          label={gt`Resets ${{ time: formatDateTimeTimestamp(resetsAt, timestampFormat) }}`}
        >
          {formatDuration(resetsIn, m)}
        </SharedTooltipTrigger>
      )}
    </div>
  );
}
