import { useAtomValue } from "@effect/atom-react";
import type { ServerSettings, ServerSettingsPatch } from "@t3tools/contracts/settings";
import type { ClientSettings } from "@t3tools/contracts/settings";
import {
  canDifferPerProject,
  changedServerSettings,
  everywhereKey,
  everywhereProjectKey,
  type EverywhereScope as Place,
  valueOnMachine,
  withServerSettings,
} from "@t3tools/shared/everywhereSettings";
import {
  CLIENT_SETTING_TRAVEL,
  SERVER_SETTING_TRAVEL,
  settingsThatTravel,
  type Travel,
} from "@t3tools/shared/everywhereSettingLists";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import type * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import { useSettingsProjectGroups } from "~/components/settings/useSettingsProjectGroups";
import type { ScopedSettingsPatch } from "~/components/settings/scopedSettings";
import {
  type EverywhereAccess,
  SettingsScopeOverride,
  SettingsScopeProvider,
  useSettingsScope,
} from "~/components/settings/SettingsScopeContext";

import {
  everywhereEntriesAtom,
  everywhereMachinesAtom,
  setDifferences,
  setEverywhere,
  setProjectOnOlderMachines,
} from "./everywhereStore";
import { commonValue } from "./scopes";
import { changeShortcut } from "./shortcuts";

const serverTravel: Readonly<Record<string, Travel | undefined>> = SERVER_SETTING_TRAVEL;
const clientTravel: Readonly<Record<string, Travel | undefined>> = CLIENT_SETTING_TRAVEL;
const TRAVELLING_CLIENT_KEYS = settingsThatTravel(CLIENT_SETTING_TRAVEL);

/**
 * What is left of a patch once the settings that travel are saved for everywhere. A saved group
 * goes too when only its travelling parts changed: sent along, it would undo a machine's own value.
 */
function restOf(patch: ScopedSettingsPatch, saved: ReadonlySet<string>): ScopedSettingsPatch {
  return Object.fromEntries(
    Object.entries(patch).filter(([key]) => {
      if (serverTravel[key] !== undefined) {
        if (key === "backgroundActivity") return !saved.has("backgroundActivityProfile");
        if (key === "storageCleanup") return ![...saved].some((name) => name.startsWith(`${key}.`));
        return serverTravel[key] === "here";
      }
      return clientTravel[key] === undefined || clientTravel[key] === "here";
    }),
  );
}

/**
 * Makes every row below it, also those of reused panels, show and save the values that apply
 * everywhere. A scope for one machine inside it saves on that machine only.
 */
export function EverywhereScope({ children }: { readonly children: ReactNode }) {
  const scope = useSettingsScope();
  const entries = useAtomValue(everywhereEntriesAtom);
  const machines = useAtomValue(everywhereMachinesAtom);
  const hereId = machines.find(({ here }) => here)?.id ?? null;
  const only = machines.length === 1 ? machines[0] : undefined;
  const valueOf = (setting: string): Schema.Json | undefined =>
    // With one machine, what it holds is what applies everywhere.
    only !== undefined
      ? valueOnMachine(entries, setting, only.id)
      : (entries[setting]?.value ?? undefined);
  const shown = (settings: ServerSettings) =>
    withServerSettings(settings, (setting) => {
      const value = valueOf(setting);
      return value === undefined && only === undefined
        ? commonValue(setting, machines, hereId)
        : value;
    });
  // A machine someone else lets the user work on keeps its settings.
  const own = new Set<string>(machines.map(({ id }) => id));
  const isOwn = ({ environmentId }: { readonly environmentId: string }) => own.has(environmentId);
  const targets = scope.targets
    .filter(isOwn)
    .map((target) => ({ ...target, settings: shown(target.settings) }));
  const target =
    targets.find(({ environmentId }) => environmentId === scope.target?.environmentId) ??
    targets[0] ??
    null;

  const clientValues: Record<string, unknown> = {};
  for (const key of TRAVELLING_CLIENT_KEYS) {
    const value = valueOf(`client.${key}`);
    if (value !== undefined) clientValues[key] = value;
  }
  const save: EverywhereAccess["save"] = (patch) => {
    const saved = new Set<string>();
    if (target !== null) {
      const serverPatch = Object.fromEntries(
        Object.entries(patch).filter(([key]) => serverTravel[key] !== undefined),
      ) as ServerSettingsPatch;
      const after = applyServerSettingsPatch(target.settings, serverPatch);
      for (const { setting, value } of changedServerSettings(target.settings, after)) {
        saved.add(setting);
        setEverywhere(setting, value);
      }
    }
    for (const [key, value] of Object.entries(patch)) {
      if (serverTravel[key] !== undefined || (clientTravel[key] ?? "here") === "here") continue;
      setEverywhere(`client.${key}`, value as Schema.Json);
    }
    return restOf(patch, saved);
  };
  return (
    <SettingsScopeOverride
      value={{
        ...scope,
        environments: scope.environments.filter(isOwn),
        connectedEnvironments: scope.connectedEnvironments.filter(isOwn),
        targets,
        target,
        everywhere: {
          ofOnePlace: false,
          clientValues: clientValues as Partial<ClientSettings>,
          save,
          clear: () => undefined,
          changeShortcut,
        },
      }}
    >
      {children}
    </SettingsScopeOverride>
  );
}

const keepScope = () => undefined;

/**
 * The values of one project or machine, or of several that share theirs, on a screen of its own.
 * What is saved there is their difference, so it also reaches a machine that is off now.
 */
export function PlaceScope({
  place,
  children,
}: {
  readonly place:
    | { readonly kind: "machine"; readonly id: string }
    /** `group` is the session list's key for the project. */
    | { readonly kind: "project"; readonly group: string }
    | { readonly kind: "several"; readonly scopes: ReadonlyArray<Place> };
  readonly children: ReactNode;
}) {
  const machines = useAtomValue(everywhereMachinesAtom);
  const groups = useSettingsProjectGroups();
  const search = (() => {
    if (place.kind === "machine") return { machine: place.id };
    if (place.kind === "project") return { project: place.group };
    // One of them that is on shows the value they all have.
    const own = machines.filter(({ id }) =>
      place.scopes.some((scope) => scope.kind === "machine" && scope.id === id),
    );
    const machine = own.find(({ settings }) => settings !== null) ?? own[0];
    if (machine !== undefined) return { machine: machine.id };
    const group = groups.find(({ memberProjects }) => copiesIn(place.scopes, memberProjects)[0]);
    return group === undefined ? {} : { project: group.projectKey };
  })();
  return (
    <SettingsScopeProvider key={JSON.stringify(place)} search={search} onChange={keepScope}>
      <PlaceValues place={place}>{children}</PlaceValues>
    </SettingsScopeProvider>
  );
}

const copiesIn = (
  scopes: ReadonlyArray<Place>,
  members: ReturnType<typeof useSettingsProjectGroups>[number]["memberProjects"],
) =>
  members.filter((copy) => {
    const key = everywhereProjectKey({ ...copy, projectId: copy.id });
    return scopes.some((scope) => scope.kind === "project" && scope.key === key);
  });

function PlaceValues({ place, children }: Parameters<typeof PlaceScope>[0]) {
  const scope = useSettingsScope();
  const entries = useAtomValue(everywhereEntriesAtom);
  const groups = useSettingsProjectGroups();
  const copies =
    place.kind === "machine"
      ? []
      : place.kind === "several"
        ? groups.flatMap(({ memberProjects }) => copiesIn(place.scopes, memberProjects))
        : (groups.find(({ projectKey }) => projectKey === place.group)?.memberProjects ?? []);
  // A group in the session list can hold several folders of one repository.
  const places: ReadonlyArray<Place> =
    place.kind === "machine"
      ? [place]
      : place.kind === "several"
        ? place.scopes
        : [
            ...new Set(copies.map((copy) => everywhereProjectKey({ ...copy, projectId: copy.id }))),
          ].map((key) => ({ kind: "project", key }));
  const [first] = places;
  const targets = scope.targets.map((target) => ({
    ...target,
    settings: withServerSettings(target.settings, (setting) =>
      first === undefined || (first.kind === "project" && !canDifferPerProject(setting))
        ? undefined
        : entries[everywhereKey(setting, first)]?.value,
    ),
  }));
  const target =
    targets.find(({ environmentId }) => environmentId === scope.target?.environmentId) ??
    targets[0] ??
    null;
  const set = (setting: string, value: Schema.Json | undefined) => {
    // A machine that has what new machines get follows them, as in the table.
    const follows = places.some(({ kind }) => kind === "everywhere");
    setDifferences(
      places
        .filter(({ kind }) => kind !== "everywhere" || value !== undefined)
        .map((scope) => ({
          setting,
          scope,
          value: follows && scope.kind === "machine" ? undefined : value,
        })),
    );
    if (copies.length > 0) {
      setProjectOnOlderMachines(
        copies.map(({ environmentId, id }) => ({ environmentId, projectId: id })),
        setting,
        value,
      );
    }
  };
  const save: EverywhereAccess["save"] = (patch) => {
    if (target === null) return patch;
    const saved = new Set<string>();
    const after = applyServerSettingsPatch(target.settings, patch as ServerSettingsPatch);
    for (const { setting, value } of changedServerSettings(target.settings, after)) {
      if (place.kind === "project" && !canDifferPerProject(setting)) continue;
      saved.add(setting);
      set(setting, value);
    }
    return restOf(patch, saved);
  };
  return (
    <SettingsScopeOverride
      value={{
        ...scope,
        targets,
        target,
        everywhere: {
          ofOnePlace: true,
          ofSeveral: place.kind === "several",
          clientValues: {},
          save,
          clear: (setting) => set(setting, undefined),
          changeShortcut,
        },
      }}
    >
      {children}
    </SettingsScopeOverride>
  );
}
