import { useAtomValue } from "@effect/atom-react";
import { EVERYWHERE, type EverywhereScope, sameValue } from "@t3tools/shared/everywhereSettings";
import type * as Schema from "effect/Schema";
import { part, plural, T, useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

import { settingsStayHereAtom } from "../machines/otherMachines";
import { SettingsStayHere } from "../machines/WhoseMachines";
import { machineValue, type SettingPlaces, valuesInUse } from "./scopes";
import { type SettingKind, useSettingValueText } from "./settingKinds";
import { ValueTable } from "./ValueTable";

type Assign = (scopes: ReadonlyArray<EverywhereScope>, value: Schema.Json | undefined) => void;

/**
 * A row's ⋯ button, and the line that says which value holds where; both open the window with the
 * table of machines and projects. For `Row`'s `more` and `note`.
 */
export function useDifferences({
  name,
  kind,
  places,
  standard,
  of,
  onAssign,
}: {
  readonly name: string;
  readonly kind: SettingKind;
  readonly places: SettingPlaces;
  /** T3 Code's own value, to go back to. */
  readonly standard?: Schema.Json | undefined;
  /** As the registry's `differs`: "computer" is an app's setting, which goes by computer. */
  readonly of: "project" | "machine" | "computer";
  readonly onAssign: Assign;
}): { readonly more: ReactNode; readonly note: ReactNode } {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const stayHere = useAtomValue(settingsStayHereAtom);
  const { everywhere } = places;
  const holds = useValuesText(kind)(places);
  const nowhere = places.machines.length < 2 && (of !== "project" || places.projects.length === 0);
  const changed =
    everywhere !== undefined &&
    standard !== undefined &&
    [everywhere, ...places.machines.map((machine) => machineValue(places, machine))].some(
      (value) => value !== undefined && !sameValue(value, standard),
    );
  if (everywhere === undefined || (nowhere && !changed && !open && !stayHere))
    return { more: null, note: null };
  return {
    more: (
      <>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={nowhere ? gt`More for ${{ name }}` : gt`Make ${{ name }} different for some`}
          title={nowhere ? gt`More` : gt`Make it different for some`}
          onClick={() => setOpen(true)}
        >
          <EllipsisIcon />
        </Button>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogPopup
            className="sm:w-fit sm:max-w-5xl sm:min-w-80"
            data-plain-buttons=""
            showCloseButton={false}
          >
            <DifferencesTable
              name={name}
              kind={kind}
              places={places}
              standard={changed ? standard : undefined}
              of={of}
              stayHere={stayHere}
              onAssign={onAssign}
              onDone={() => setOpen(false)}
            />
          </DialogPopup>
        </Dialog>
      </>
    ),
    note:
      holds === null ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate rounded-sm text-start text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
                onClick={() => setOpen(true)}
              />
            }
          >
            {holds}
          </TooltipTrigger>
          <TooltipPopup>{holds}</TooltipPopup>
        </Tooltip>
      ),
  };
}

/** What holds where, such as "13 on 6 machines, 15 on 3"; null while it is one value. */
function useValuesText(kind: SettingKind): (places: SettingPlaces) => string | null {
  const gt = useGT();
  const textOf = useSettingValueText(kind);
  return (places) => {
    const used = valuesInUse(places);
    if (used === null) return null;
    const onMachines = used.machines.map(({ value: held, count }, index) => {
      const value = textOf(held);
      return index > 0
        ? gt`${{ value }} on ${{ count }}`
        : gt`${plural(
            { count },
            {
              one: part`${{ value }} on ${{ count }} machine`,
              other: part`${{ value }} on ${{ count }} machines`,
            },
          )}`;
    });
    const onNew =
      used.onlyNew && places.everywhere !== undefined
        ? [gt`${{ value: textOf(places.everywhere) }} on new ones`]
        : [];
    const inProjects = used.projects.map(({ value: held, count }, index) => {
      const value = textOf(held);
      return index > 0
        ? gt`${{ value }} in ${{ count }}`
        : gt`${plural(
            { count },
            {
              one: part`${{ value }} in ${{ count }} project`,
              other: part`${{ value }} in ${{ count }} projects`,
            },
          )}`;
    });
    return [...onMachines, ...onNew, ...inProjects].join(", ");
  };
}

function DifferencesTable({
  name,
  kind,
  places,
  standard,
  of,
  stayHere,
  onAssign,
  onDone,
}: {
  readonly name: string;
  readonly kind: SettingKind;
  readonly places: SettingPlaces;
  /** Only while a value differs from it. */
  readonly standard: Schema.Json | undefined;
  readonly of: "project" | "machine" | "computer";
  readonly onAssign: Assign;
  /** Other machines are known, but nothing is shared with them. */
  readonly stayHere: boolean;
  readonly onDone: () => void;
}) {
  const titleId = useId();
  const textOf = useSettingValueText(kind);
  const withMachines = places.machines.length > 1;
  const withProjects = of === "project" && places.projects.length > 0;
  return (
    <div className="flex min-h-0 flex-col px-4.5 py-4">
      <div className="flex items-center justify-between gap-6">
        <DialogTitle id={titleId} className="min-w-0">
          {name}
        </DialogTitle>
        <Button size="sm" variant="outline" data-slot="dialog-action" onClick={onDone}>
          <T>Done</T>
        </Button>
      </div>
      {stayHere ? <SettingsStayHere className="mt-3" /> : null}
      {standard === undefined ? null : (
        <div className="mt-2">
          <Button
            size="xs"
            variant="outline"
            title={textOf(standard)}
            onClick={() =>
              onAssign(
                [
                  EVERYWHERE,
                  ...(withMachines ? places.machines : []).map(
                    ({ id }) => ({ kind: "machine", id }) as const,
                  ),
                ],
                standard,
              )
            }
          >
            <T>Back to T3 Code's default</T>
          </Button>
        </div>
      )}
      {withMachines || withProjects ? (
        <div className="mt-3 flex min-h-0 flex-col">
          <ValueTable
            kind={kind}
            places={places}
            withProjects={withProjects}
            labelledBy={titleId}
            onAssign={onAssign}
          />
        </div>
      ) : null}
      {withMachines && withProjects ? (
        <p className="mt-2 text-xs leading-4.25 text-muted-foreground">
          <T>If a project and a machine both differ, the project wins.</T>
        </p>
      ) : null}
    </div>
  );
}
