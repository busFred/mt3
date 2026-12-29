import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import { ServerProvider } from "@t3tools/contracts/server";
import { ACCOUNT_NAME_PREFIX } from "@t3tools/shared/everywhereAccounts";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";

/** What the usage limits are counted from. Saved by the main window's page, as `TrayData` is. */
const TrayUsage = Schema.Struct({
  environments: Schema.Array(
    Schema.Struct({
      id: EnvironmentId,
      label: Schema.String,
      providers: Schema.Array(ServerProvider),
      sources: Schema.optional(UsageLimitSourceSnapshots),
    }),
  ),
  names: EverywhereSettings,
});
type TrayUsage = typeof TrayUsage.Type;

const TRAY_USAGE_KEY = "t3code:tray-usage:v1";
const NO_USAGE: TrayUsage = { environments: [], names: {} };

export function trayUsageOf(
  presentations: LimitPresentations,
  names: EverywhereSettings,
): TrayUsage {
  return {
    environments: [...presentations].flatMap(([id, { entry, serverConfig }]) =>
      serverConfig === null
        ? []
        : {
            id,
            label: entry.target.label,
            // The lists are long and say nothing about usage.
            providers: serverConfig.providers.map(
              ({
                subProviders: _subProviders,
                updateRequiredModels: _updateRequiredModels,
                workspaceSnapshots: _workspaceSnapshots,
                ...provider
              }) => ({ ...provider, models: [], slashCommands: [], skills: [] }),
            ),
            sources: serverConfig.usageLimitSources,
          },
    ),
    names: Object.fromEntries(
      Object.entries(names).filter(([key]) => key.startsWith(ACCOUNT_NAME_PREFIX)),
    ),
  };
}

export const writeTrayUsage = (usage: TrayUsage) =>
  writeLocalStorageValue(TRAY_USAGE_KEY, usage, NO_USAGE, TrayUsage);

export function readTrayUsage(): {
  readonly presentations: LimitPresentations;
  readonly names: EverywhereSettings;
} {
  const { environments, names } = readLocalStorageValue(TRAY_USAGE_KEY, NO_USAGE, TrayUsage);
  return {
    presentations: new Map(
      environments.map(({ id, label, providers, sources }) => [
        id,
        { entry: { target: { label } }, serverConfig: { providers, usageLimitSources: sources } },
      ]),
    ),
    names,
  };
}
