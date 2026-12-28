import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { EVERYWHERE, type EverywhereScope, sameValue } from "@t3tools/shared/everywhereSettings";
import type * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { cellClass, lineClass, machineCellClass } from "~/components/ui/machine-table";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { NativeRadio } from "~/components/ui/radio-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import { RowLabelContext } from "../ui/rowLabel";
import { machineValue, type SettingPlaces } from "./scopes";
import {
  columnChoices,
  columnStart,
  ColumnValue,
  type SettingKind,
  useSettingValueText,
} from "./settingKinds";

type Json = Schema.Json;

interface Column {
  readonly id: string;
  /** Undefined in a new column until it gets one. */
  readonly value: Json | undefined;
  /** The rows chosen in a column that has no value to save for them yet. */
  readonly waiting: ReadonlyArray<string>;
  /** Just added: its control gets the focus. */
  readonly isNew?: boolean;
}

interface PlaceRow {
  readonly key: string;
  readonly name: string;
  readonly scope: EverywhereScope;
  readonly value: Json | undefined;
  readonly mark?: ReactNode;
  /** Why it is gray. */
  readonly reason?: string | undefined;
  /** Nothing can be chosen for it now. */
  readonly locked?: boolean;
  /** From t3.json: a project that has no value of its own to take away. */
  readonly fromFile?: boolean;
}

const rowClass = "h-8 py-1";
const headClass = cn(cellClass, "sticky top-0 z-1 bg-background");
const centeredClass = "px-3 pe-3 text-center";
const focusFirst = (head: HTMLElement | null) =>
  head?.querySelector<HTMLElement>("input, textarea, button")?.focus();

/** A row for each machine and project, a column for each value; a row has one value. */
export function ValueTable({
  kind,
  places,
  withProjects,
  labelledBy,
  onAssign,
}: {
  readonly kind: SettingKind;
  readonly places: SettingPlaces;
  readonly withProjects: boolean;
  readonly labelledBy: string;
  readonly onAssign: (scopes: ReadonlyArray<EverywhereScope>, value: Json | undefined) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const textOf = useSettingValueText(kind);
  const group = useId();
  const nextId = useRef(0);
  const newId = () => `own:${nextId.current++}`;

  const reasons = {
    off: gt`Not connected now. It takes its value when it is back.`,
    old: gt`Its T3 Code is too old for this. It takes its value once it is updated.`,
    unreachable: gt`Not connected, and its T3 Code is too old to take a value later.`,
  };
  const machines: ReadonlyArray<PlaceRow> =
    places.machines.length < 2
      ? []
      : [
          ...places.machines.map((machine) => ({
            key: `machine:${machine.id}`,
            name: machine.label,
            scope: { kind: "machine", id: machine.id } as const,
            value: machineValue(places, machine),
            mark: machine.here ? <T>this one</T> : undefined,
            reason: machine.notYet && reasons[machine.notYet],
            locked: machine.notYet === "unreachable",
          })),
          { key: "new", name: gt`New machines`, scope: EVERYWHERE, value: places.everywhere },
        ];
  const projects: ReadonlyArray<PlaceRow> = withProjects
    ? places.projects.map(({ key, label, value, fromFile }) => ({
        key: `project:${key}`,
        name: label,
        scope: { kind: "project", key },
        value,
        mark: fromFile ? <T>from t3.json</T> : undefined,
        fromFile,
      }))
    : [];
  const rows = [...machines, ...projects];

  const { always, picks } = columnChoices(kind);
  const inUse = rows.flatMap(({ value }) => (value === undefined ? [] : [value]));
  // Kept while the table is open, so nothing jumps and a choice can be taken back.
  const [columns, setColumns] = useState<ReadonlyArray<Column>>(() =>
    inOrder([...always, ...inUse], [...always, ...picks.map(({ value }) => value)]).map(
      (value) => ({ id: `start:${canonicalizeJson(value)}`, value, waiting: [] }),
    ),
  );
  const shown: ReadonlyArray<Column> = [
    ...columns,
    // A value another machine or window brought in the meantime.
    ...distinct(inUse)
      .filter((value) => !columns.some((column) => sameValue(column.value, value)))
      .map((value) => ({ id: `seen:${canonicalizeJson(value)}`, value, waiting: [] })),
  ];
  const isChosen = (row: PlaceRow, column: Column) => {
    const waitsIn = shown.find(({ waiting }) => waiting.includes(row.key));
    return waitsIn === undefined
      ? row.value !== undefined && sameValue(row.value, column.value)
      : waitsIn === column;
  };

  const choose = (chosen: ReadonlyArray<PlaceRow>, column: Column | null) => {
    const open = chosen.filter(({ locked }) => !locked);
    const keys = open.map(({ key }) => key);
    const waits = column !== null && column.value === undefined;
    setColumns(
      columns.map((other) => ({
        ...other,
        waiting: [
          ...other.waiting.filter((key) => !keys.includes(key)),
          ...(waits && other.id === column.id ? keys : []),
        ],
      })),
    );
    if (waits || open.length === 0) return;
    onAssign(
      open.map(({ scope }) => scope),
      column?.value,
    );
  };
  const edit = (column: Column, value: Json) => {
    const changed = rows.filter((row) => !row.fromFile && isChosen(row, column));
    const next: Column = { id: column.id, value, waiting: [] };
    setColumns(
      // Two columns with one value are one.
      shown.some((other) => other.id !== column.id && sameValue(other.value, value))
        ? columns.filter(({ id }) => id !== column.id)
        : columns.some(({ id }) => id === column.id)
          ? columns.map((other) => (other.id === column.id ? next : other))
          : [...columns, { ...next, id: newId() }],
    );
    if (changed.length > 0) {
      onAssign(
        changed.map(({ scope }) => scope),
        value,
      );
    }
  };

  const start = columnStart(kind, inUse);
  const add = (value: Json | undefined) =>
    setColumns([
      ...columns,
      {
        id: newId(),
        value: shown.some((column) => sameValue(column.value, value)) ? undefined : value,
        waiting: [],
        isNew: kind.kind !== "choice",
      },
    ]);
  const unused = picks.filter(
    ({ value }) => !shown.some((column) => sameValue(column.value, value)),
  );
  const addLabel = (
    <>
      <PlusIcon />
      <T context="the value of a setting">Value</T>
    </>
  );
  const hasNewColumn = shown.some(({ value }) => value === undefined);
  const adder =
    unused.length > 0 ? (
      <Menu>
        <MenuTrigger render={<Button size="xs" variant="outline" />}>{addLabel}</MenuTrigger>
        <MenuPopup align="end">
          {unused.map((option) => (
            <MenuItem key={canonicalizeJson(option.value)} onClick={() => add(option.value)}>
              {m(option.label)}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    ) : kind.kind === "number" || (kind.kind === "own" && start !== null) ? (
      <Button size="xs" variant="outline" disabled={hasNewColumn} onClick={() => add(start)}>
        {addLabel}
      </Button>
    ) : null;

  const nameOf = ({ value }: Column) => (value === undefined ? gt`New value` : textOf(value));
  const all = (column: Column) => {
    const value = nameOf(column);
    const label =
      machines.length > 0
        ? gt`Use ${{ value }} on every machine`
        : gt`Use ${{ value }} in every project`;
    const own = (machines.length > 0 ? machines : projects).filter(({ fromFile }) => !fromFile);
    return (
      <Button
        size="xs"
        variant="outline"
        aria-label={label}
        title={label}
        onClick={() => choose(own, column)}
      >
        <T context="every machine">All</T>
      </Button>
    );
  };
  const byMachineLabel = gt`Let every project go by its machine`;
  const byMachine = (
    <div className="flex items-center justify-center gap-1.5">
      <T>Like its machine</T>
      <Button
        size="xs"
        variant="outline"
        aria-label={byMachineLabel}
        title={byMachineLabel}
        onClick={() =>
          choose(
            projects.filter(({ fromFile }) => !fromFile),
            null,
          )
        }
      >
        <T context="every project">All</T>
      </Button>
    </div>
  );
  const line = (row: PlaceRow) => (
    <tr key={row.key}>
      <th scope="row" className={cn(machineCellClass, rowClass)}>
        <Hint text={row.reason} className={lineClass}>
          <span className={cn("max-w-32 truncate sm:max-w-56", row.reason && "opacity-64")}>
            {row.name}
          </span>
          {row.mark ? <span className="text-xs text-muted-foreground">{row.mark}</span> : null}
          {row.reason ? <span className="sr-only">{row.reason}</span> : null}
        </Hint>
      </th>
      {shown.map((column) => (
        <td key={column.id} className={cn(cellClass, rowClass, centeredClass)}>
          <Hint text={row.reason}>
            <NativeRadio
              name={`${group}${row.key}`}
              aria-label={gt`${{ value: nameOf(column) }} for ${{ place: row.name }}`}
              disabled={row.locked}
              checked={isChosen(row, column)}
              onChange={() => choose([row], column)}
            />
          </Hint>
        </td>
      ))}
      <td className={cn(cellClass, rowClass, centeredClass)}>
        {row.scope.kind === "project" ? (
          <Hint text={row.fromFile ? gt`Its value comes from the project's t3.json.` : undefined}>
            <NativeRadio
              name={`${group}${row.key}`}
              aria-label={gt`Like its machine, for ${{ place: row.name }}`}
              disabled={row.fromFile}
              checked={
                row.value === undefined && !shown.some(({ waiting }) => waiting.includes(row.key))
              }
              onChange={() => choose([row], null)}
            />
          </Hint>
        ) : null}
      </td>
      <td className={cn(cellClass, rowClass, "p-0")} />
    </tr>
  );

  return (
    <div className="min-h-0 overflow-auto">
      <table
        className="w-full border-separate border-spacing-0 text-sm"
        aria-labelledby={labelledBy}
      >
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className={cn(machineCellClass, "top-0 z-2")}>
              {machines.length > 0 ? <T>Machine</T> : <T>Project</T>}
            </th>
            {shown.map((column) => (
              <th
                key={column.id}
                ref={column.isNew ? focusFirst : undefined}
                scope="col"
                className={cn(headClass, centeredClass)}
              >
                <div className="flex items-center justify-center gap-1.5 text-foreground">
                  <RowLabelContext value={{ nameId: labelledBy, helpId: undefined }}>
                    <ColumnValue
                      kind={kind}
                      value={column.value}
                      start={start}
                      places={rows.filter((row) => isChosen(row, column)).map(({ scope }) => scope)}
                      onChange={(value) => edit(column, value)}
                    />
                  </RowLabelContext>
                  {all(column)}
                </div>
              </th>
            ))}
            <th scope="col" className={cn(headClass, centeredClass)}>
              <div className="flex items-center justify-center gap-3 text-foreground">
                {machines.length > 0 ? null : byMachine}
                {adder}
              </div>
            </th>
            {/* Takes the width that is left, so the other columns are as wide as their content. */}
            <th aria-hidden className={cn(headClass, "w-full p-0")} />
          </tr>
        </thead>
        <tbody>{machines.map(line)}</tbody>
        {projects.length > 0 && machines.length > 0 ? (
          <tbody>
            <tr>
              <th scope="colgroup" className={cn(machineCellClass, "font-semibold")}>
                <T>Projects</T>
              </th>
              {shown.map(({ id }) => (
                <td key={id} className={cellClass} />
              ))}
              <td className={cn(cellClass, centeredClass)}>{byMachine}</td>
              <td className={cn(cellClass, "p-0")} />
            </tr>
          </tbody>
        ) : null}
        <tbody>{projects.map(line)}</tbody>
      </table>
    </div>
  );
}

/** Tells why a row is gray when the mouse rests on it. */
function Hint({
  text,
  className,
  children,
}: {
  readonly text: string | undefined;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  if (text === undefined) return <span className={className}>{children}</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={className} />}>{children}</TooltipTrigger>
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}

const distinct = (values: ReadonlyArray<Json>): ReadonlyArray<Json> => [
  ...new Map(values.map((value) => [canonicalizeJson(value), value])).values(),
];

/** Fixed values first, in their own order, then numbers from low to high, then the rest. */
function inOrder(values: ReadonlyArray<Json>, fixed: ReadonlyArray<Json>): ReadonlyArray<Json> {
  const place = (value: Json) => {
    const index = fixed.findIndex((option) => sameValue(option, value));
    return index === -1 ? fixed.length : index;
  };
  return distinct(values).toSorted(
    (left, right) =>
      place(left) - place(right) ||
      (typeof left === "number" && typeof right === "number" ? left - right : 0),
  );
}
