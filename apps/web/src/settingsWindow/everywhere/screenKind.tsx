import { useAtomValue } from "@effect/atom-react";
import {
  EVERYWHERE,
  everywhereKey,
  type EverywhereScope,
  everywhereProjectKey,
  parseEverywhereKey,
} from "@t3tools/shared/everywhereSettings";
import type * as Schema from "effect/Schema";
import { type Msg, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { useSettingsProjectGroups } from "~/components/settings/useSettingsProjectGroups";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import { PlaceScope } from "./EverywhereScope";
import { everywhereMachinesAtom } from "./everywhereStore";
import type { SettingKind } from "./settingKinds";

/** A value too big for a line, such as a list: "Edit" opens `screen` for those places. */
export function screenKind(
  screen: string,
  text: (value: Schema.Json) => string | Msg,
): SettingKind {
  return {
    kind: "own",
    text,
    control: ({ places }) => <EditOnScreen screen={screen} places={places} />,
  };
}

/** Marks a screen for several places at once; one of them alone has its own link. */
const SEVERAL = "places:";

function EditOnScreen({
  screen,
  places = [EVERYWHERE],
}: {
  readonly screen: string;
  readonly places: ReadonlyArray<EverywhereScope> | undefined;
}) {
  const { openScreen } = useSettingsWindowLocation();
  const groups = useSettingsProjectGroups();
  const [place, ...others] = places;
  const item = (() => {
    if (place === undefined || others.length > 0) {
      // "Everywhere" first: it is what the others may follow.
      const sorted = places.toSorted(
        (left, right) => Number(right.kind === "everywhere") - Number(left.kind === "everywhere"),
      );
      return `${SEVERAL}${sorted.map((scope) => everywhereKey("", scope)).join("\n")}`;
    }
    if (place.kind === "machine") return `machine:${place.id}`;
    if (place.kind !== "project") return undefined;
    const group = groups.find(({ memberProjects }) =>
      memberProjects.some(
        (copy) => everywhereProjectKey({ ...copy, projectId: copy.id }) === place.key,
      ),
    );
    return group === undefined ? undefined : `project:${group.projectKey}`;
  })();
  return (
    <ButtonControl
      disabled={place === undefined || (place.kind === "project" && item === undefined)}
      onClick={() => openScreen(screen, item)}
    >
      <T context="verb, opens an editor">Edit</T>
    </ButtonControl>
  );
}

/** A screen's content for the places its link names, or for everywhere. */
export function ScreenPlace({
  item,
  children,
}: {
  readonly item: string | undefined;
  readonly children: ReactNode;
}) {
  if (item === undefined) return children;
  const at = item.indexOf(":");
  const rest = item.slice(at + 1);
  if (item.startsWith(SEVERAL)) {
    const scopes = rest.split("\n").map((key) => parseEverywhereKey(key).scope);
    return (
      <PlaceScope place={{ kind: "several", scopes }}>
        <NamesOfPlaces scopes={scopes} />
        {children}
      </PlaceScope>
    );
  }
  return (
    <PlaceScope
      place={
        item.startsWith("machine:")
          ? { kind: "machine", id: rest }
          : { kind: "project", group: rest }
      }
    >
      {children}
    </PlaceScope>
  );
}

function NamesOfPlaces({ scopes }: { readonly scopes: ReadonlyArray<EverywhereScope> }) {
  const gt = useGT();
  const machines = useAtomValue(everywhereMachinesAtom);
  const groups = useSettingsProjectGroups();
  const names = scopes.flatMap((scope) => {
    if (scope.kind === "everywhere") return gt`new machines`;
    if (scope.kind === "machine") return machines.find(({ id }) => id === scope.id)?.label ?? [];
    if (scope.kind !== "project") return [];
    return (
      groups
        .flatMap(({ memberProjects }) => memberProjects)
        .find((copy) => everywhereProjectKey({ ...copy, projectId: copy.id }) === scope.key)
        ?.title ?? []
    );
  });
  return (
    <p className="mb-2 text-sm text-muted-foreground">
      <T>
        For <Var>{names.join(", ")}</Var>
      </T>
    </p>
  );
}
