import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  antigravityModelFamily,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  collectUnreadLimitAccounts,
  displayLimitWindows,
  evenPaceMarkPercent,
  limitPoolHeader,
  remainingPercent,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { msg, part, plural } from "gt-react";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import type { MessageResolver } from "../i18n/messages";
import type { RenameTarget } from "./renameAccount";

export interface LimitCell {
  readonly key: string;
  readonly label: string;
  /** Null without a value; `reason` then says why. */
  readonly remaining: number | null;
  readonly resetsAt?: string | undefined;
  /** What would be left if the limit were used up evenly until its reset; null when unknown. */
  readonly evenPace?: number | null | undefined;
  readonly reason?: string | undefined;
}

export interface LimitLine {
  readonly key: string;
  /** Null for an account known only by its e-mail address. */
  readonly name: string | null;
  /** Tells apart two accounts of the same name. */
  readonly detail?: string | undefined;
  readonly account?: LimitAccount | undefined;
  /** What Rename changes; `named` is the name to start from, `standard` what an empty one gives. */
  readonly rename?:
    | (RenameTarget & { readonly named: string; readonly standard: string })
    | undefined;
  readonly cells: readonly LimitCell[];
}

export interface LimitHead {
  readonly label: string;
  /** The models it is for, where an account has the same limits several times. */
  readonly family?: string | undefined;
}

export interface LimitGroup {
  readonly key: string;
  readonly label: string;
  readonly driver?: ProviderDriverKind | undefined;
  /** The names of its limits, one for each cell of its lines. */
  readonly heads: readonly LimitHead[];
  readonly lines: readonly LimitLine[];
}

type Column = readonly [head: LimitHead, windows: readonly LimitPoolWindow[]];

const FAMILY_NAMES = {
  gemini: "Gemini",
  claudeAndGpt: msg("Claude and GPT"),
} as const;

/** The usage limits of every account as lines, in the order of Usage → Limits. */
export function collectLimitGroups(
  presentations: LimitPresentations,
  now: number,
  driverLabel: (driver: ProviderDriverKind) => string,
  m: MessageResolver,
  names: EverywhereSettings = {},
): readonly LimitGroup[] {
  const pools = collectLimitPools(collectLimitAccounts(presentations, names), now);
  const unread = collectUnreadLimitAccounts(presentations, names);
  const drivers = new Set([...pools, ...unread].map(({ driver }) => driver));
  const accountGroups = [...drivers].map((driver): LimitGroup => {
    const pool = pools.find((candidate) => candidate.driver === driver);
    const label = driverLabel(driver);
    const missing = unread.filter((account) => account.driver === driver);
    const { heads, lines } = pool ? poolLines(pool, label, now, m) : { heads: [], lines: [] };
    return {
      key: driver,
      label: pool ? limitPoolHeader(pool, label).label : label,
      driver,
      heads,
      lines: withDetails([
        ...lines,
        ...missing.map((account) => {
          const reason = limitsNotice(account.limits, m) ?? undefined;
          return {
            key: account.key,
            name: accountName(account, label),
            account,
            rename: renameOf(account, label),
            cells: (heads.length === 0 ? [{ label: "" }] : heads).map(({ label }, index) => ({
              key: String(index),
              label,
              remaining: null,
              reason,
            })),
          };
        }),
      ]),
    };
  });
  return [...accountGroups, ...sourceGroups(presentations, now, m, names)];
}

/** Null for one without a name of its own: its address says more than the agent's name again. */
const accountName = (account: LimitAccount, driverLabel: string) =>
  !account.isNamed && account.email ? null : (account.displayName ?? driverLabel);

const renameOf = (account: LimitAccount, driverLabel: string) =>
  account.naming && {
    ...account.naming,
    driver: account.driver,
    named: account.isNamed ? (account.displayName ?? "") : "",
    standard: account.email ?? account.hubName ?? driverLabel,
  };

function withDetails(lines: readonly LimitLine[]): readonly LimitLine[] {
  const counts = new Map<string | null, number>();
  for (const { name } of lines) counts.set(name, (counts.get(name) ?? 0) + 1);
  return lines.map((line) =>
    line.name !== null && counts.get(line.name)! > 1
      ? {
          ...line,
          detail: line.account?.environments[0]?.label ?? line.account?.sourceLabel ?? undefined,
        }
      : line,
  );
}

function poolLines(pool: LimitPool, driverLabel: string, now: number, m: MessageResolver) {
  const windows = displayLimitWindows(pool);
  const families = new Set(
    pool.driver === "antigravity" ? windows.map(antigravityModelFamily) : [],
  );
  // An Antigravity account has its limits once for each family of models.
  const byFamily = families.size > 1;
  const columns = new Map<string, readonly [LimitHead, LimitPoolWindow[]]>();
  for (const window of windows) {
    const family = byFamily ? antigravityModelFamily(window) : null;
    const key = byFamily ? `${family}:${window.kind}` : `${window.kind}:${window.id}`;
    const same = columns.get(key);
    if (same) {
      same[1].push(window);
      continue;
    }
    const familyName = family === null ? undefined : m(FAMILY_NAMES[family]);
    columns.set(key, [
      {
        label: headLabel(window, pool, byFamily, m),
        ...(familyName ? { family: familyName } : {}),
      },
      [window],
    ]);
  }
  return {
    heads: [...columns.values()].map(([head]) => head),
    lines: pool.accounts.map((account): LimitLine => ({
      key: account.key,
      name: accountName(account, driverLabel),
      account,
      rename: renameOf(account, driverLabel),
      cells: [...columns].map(([key, column]) => ({ key, ...cell(account, column, now, m) })),
    })),
  };
}

/** Its length says more than "Session"; a name of its own, such as a model's, stays. */
function headLabel(
  window: LimitPoolWindow,
  pool: LimitPool,
  namesFamily: boolean,
  m: MessageResolver,
): string {
  if (pool.driver === "cursor") {
    return cursorUsageWindowDetails(window.id, pool, m)?.label ?? window.label;
  }
  const isPlain = (name: string) => namesFamily || window.label.trim().toLowerCase() === name;
  if (window.kind === "weekly" && isPlain("weekly")) return m(msg("Week"));
  if (window.kind !== "session" || !isPlain("session")) return window.label;
  const minutes = window.members[0]?.window.windowDurationMins;
  return minutes !== undefined && minutes > 0 && minutes % 60 === 0
    ? m(
        msg`${plural({ count: minutes / 60 }, { one: part`${{ hours: minutes / 60 }} hour`, other: part`${{ hours: minutes / 60 }} hours` })}`,
      )
    : m(msg("Session"));
}

function cell(
  account: LimitAccount,
  [{ label }, windows]: Column,
  now: number,
  m: MessageResolver,
): Omit<LimitCell, "key"> {
  const columns = windows.flatMap((window) =>
    window.columns.filter((column) => column.account.key === account.key),
  );
  const read = columns.find((column) => column.window !== null);
  if (read?.window) return { label, ...value(read.window, now) };
  const waiting = columns.some((column) => "expired" in column && column.expired === true);
  return {
    label,
    remaining: null,
    reason: waiting
      ? m(msg("Waiting to refresh"))
      : account.limits.zeroSpendCap && windows[0]?.kind === "monthly"
        ? m(msg("$0 cap"))
        : m(msg("Not reported for this account")),
  };
}

const value = (window: ServerProviderUsageWindow, now: number) => ({
  remaining: remainingPercent(window),
  resetsAt: window.resetsAt,
  evenPace: evenPaceMarkPercent(window, now),
});

/** Usage sources other than an agent's own login, and those that could not be read. */
function sourceGroups(
  presentations: LimitPresentations,
  now: number,
  m: MessageResolver,
  names: EverywhereSettings,
): readonly LimitGroup[] {
  const groups = collectHttpQuotaSources(presentations, names).map((source): LimitGroup => {
    const accounts = source.quotaAccounts ?? [];
    const labels = new Map(
      accounts.flatMap(({ windows }) =>
        windows.map((window) => [`${window.kind}:${window.id}`, window.label] as const),
      ),
    );
    return {
      key: `source:${source.key}`,
      label: source.label,
      heads: [...labels.values()].map((label) => ({ label })),
      lines: accounts.map((account) => ({
        key: account.id,
        name: account.label,
        rename: {
          identities: account.identities,
          ownName: account.ownName,
          instances: account.instances,
          named: account.label === account.sourceName ? "" : account.label,
          standard: account.sourceName,
        },
        cells: [...labels].map(([key, label]) => {
          const window = account.windows.find((window) => `${window.kind}:${window.id}` === key);
          if (window && !(Date.parse(window.resetsAt ?? "") <= now)) {
            return { key, label, ...value(window, now) };
          }
          return {
            key,
            label,
            remaining: null,
            reason: window ? m(msg("Waiting to refresh")) : m(msg("Not reported for this account")),
          };
        }),
      })),
    };
  });
  const failed = new Map<string, LimitGroup>();
  for (const presentation of presentations.values()) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.accounts.length > 0 || source.quotaAccounts?.length) continue;
      const name = presentation.entry.target.label;
      const key = `${name}:${source.id}`;
      failed.set(key, {
        key: `failed:${key}`,
        label: source.label,
        heads: [],
        lines: [
          {
            key,
            name,
            cells: [
              {
                key: "",
                label: "",
                remaining: null,
                reason: source.error ?? m(msg("No accounts reported.")),
              },
            ],
          },
        ],
      });
    }
  }
  return [...groups, ...failed.values()];
}
