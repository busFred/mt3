import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveIdleCompaction } from "@t3tools/contracts/settings";
import { accountSettingKey, readAccountSetting } from "@t3tools/shared/everywhereAccounts";
import type { EverywhereScope } from "@t3tools/shared/everywhereSettings";
import type * as Schema from "effect/Schema";

import { type EverywhereSetting, useEverywhereSetting } from "../everywhere/useSettingPlaces";
import type { OpenAccount } from "./useAccount";
import { useAccountOnMachines } from "./useAccountOnMachines";

/** An account's "Shorten when idle": everywhere, and the machines that differ. */
export function useAccountIdleCompaction({
  account: { instanceId, driver },
  environmentId,
  settings,
}: OpenAccount): EverywhereSetting {
  const name = "accountIdleCompaction";
  const {
    places: all,
    set,
    assign,
    standard,
  } = useEverywhereSetting(accountSettingKey(name, instanceId));
  const { editConfig } = useAccountOnMachines(instanceId, driver);
  const write = (ids: ReadonlyArray<string>, mode: Schema.Json | undefined) =>
    void editConfig(ids as ReadonlyArray<EnvironmentId>, "idleCompaction", () => mode);

  // Someone else's machine has no part in what this user sets everywhere.
  if (!all.machines.some(({ id }) => id === environmentId)) {
    return {
      places: {
        everywhere: resolveIdleCompaction(settings, instanceId),
        machines: [],
        projects: [],
      },
      set: (_scope, mode) => write([environmentId], mode),
      assign: (_scopes, mode) => write([environmentId], mode),
      standard,
    };
  }

  // One that is off may have the account; one that is on and lacks it has nothing to choose.
  const machines = all.machines.filter(
    (machine) =>
      machine.settings === null ||
      readAccountSetting(machine.settings, { name, accountId: instanceId }) !== undefined,
  );
  const places = { ...all, machines };
  return {
    places,
    assign: (scopes, mode) => {
      // One that lacks the account is like a new machine: it may get the account later.
      const lacking = scopes.some(({ kind }) => kind === "everywhere")
        ? all.machines.filter((machine) => !machines.includes(machine))
        : [];
      assign([...scopes, ...lacking.map(({ id }) => ({ kind: "machine", id }) as const)], mode);
      const older = machines.filter(
        ({ id, keepsEverywhere }) =>
          !keepsEverywhere && scopes.some((scope) => scope.kind === "machine" && scope.id === id),
      );
      if (older.length > 0)
        write(
          older.map(({ id }) => id),
          mode,
        );
    },
    standard,
    set: (scope: EverywhereScope, mode: Schema.Json | undefined) => {
      set(scope, mode);
      // An older version is written to directly.
      const older = machines.filter((machine) => !machine.keepsEverywhere);
      const reached = older.filter(({ id, value }) =>
        scope.kind === "machine" ? id === scope.id : value === undefined,
      );
      if (reached.length > 0)
        write(
          reached.map(({ id }) => id),
          mode ?? places.everywhere,
        );
    },
  };
}
