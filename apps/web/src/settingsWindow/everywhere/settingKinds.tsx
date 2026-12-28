import { type EverywhereScope, sameValue } from "@t3tools/shared/everywhereSettings";
import type * as Schema from "effect/Schema";
import { type Msg, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

import { NumberControl, SelectControl, SwitchControl } from "../ui/controls";

type Json = Schema.Json;

export interface SettingChoice {
  readonly value: Json;
  readonly label: string | Msg;
}

/** How a setting's value is shown and changed, in its row and in its table of machines. */
export type SettingKind =
  | { readonly kind: "switch" }
  | {
      readonly kind: "choice";
      readonly options: readonly SettingChoice[];
      /** Names a value that is not one of the options, such as "Custom". */
      readonly other?: string | Msg;
    }
  | {
      readonly kind: "number";
      readonly unit?: string | Msg;
      readonly min?: number;
      readonly max?: number;
      readonly step?: number;
      /** Names the value null. */
      readonly none?: string | Msg;
      /** For a value saved in another unit, such as milliseconds. */
      readonly read?: (value: Json) => number;
      readonly write?: (value: number) => Json;
    }
  | {
      /** A control of its own, such as a model or a text. */
      readonly kind: "own";
      /** Fixed choices besides a value of its own, such as "None". */
      readonly options?: readonly SettingChoice[];
      /** The value its own control starts with, such as in a new column. */
      readonly start?: () => Json | null;
      readonly text: (value: Json) => string | Msg;
      readonly control: (props: {
        readonly value: Json;
        readonly onChange: (value: Json) => void;
        readonly disabled: boolean;
        /** The machines and projects that have this value; absent on the row itself. */
        readonly places?: ReadonlyArray<EverywhereScope>;
      }) => ReactNode;
    };

const numberOf = (kind: Extract<SettingKind, { kind: "number" }>, value: Json) =>
  kind.read ? kind.read(value) : typeof value === "number" ? value : 0;

export function useSettingValueText(kind: SettingKind): (value: Json) => string {
  const gt = useGT();
  const m = useMessages();
  return (value) => {
    if (kind.kind === "switch") {
      return value === true
        ? gt({ context: "setting value" })`On`
        : gt({ context: "setting value" })`Off`;
    }
    if (kind.kind === "choice") {
      const label =
        kind.options.find((option) => sameValue(option.value, value))?.label ?? kind.other;
      return label === undefined ? gt({ context: "setting value" })`Custom` : m(label);
    }
    if (kind.kind === "own") {
      return m(
        kind.options?.find((option) => sameValue(option.value, value))?.label ?? kind.text(value),
      );
    }
    if (value === null && kind.none !== undefined) return m(kind.none);
    const number = String(numberOf(kind, value));
    return kind.unit === undefined ? number : `${number} ${m(kind.unit)}`;
  };
}

function KindNumber({
  kind,
  value,
  onChange,
  disabled = false,
}: {
  readonly kind: Extract<SettingKind, { kind: "number" }>;
  readonly value: Json | undefined;
  readonly onChange: (value: Json) => void;
  readonly disabled?: boolean;
}) {
  const m = useMessages();
  return (
    <NumberControl
      value={value === undefined || value === null ? null : numberOf(kind, value)}
      {...(value === null && kind.none !== undefined ? { placeholder: m(kind.none) } : {})}
      onCommit={(next) => onChange(kind.write ? kind.write(next) : next)}
      unit={kind.unit === undefined ? undefined : m(kind.unit)}
      min={kind.min ?? 0}
      {...(kind.max === undefined ? {} : { max: kind.max })}
      {...(kind.step === undefined ? {} : { step: kind.step })}
      disabled={disabled}
    />
  );
}

/** A row's control. Without a value, no machine that knows it is connected. */
export function SettingValueControl({
  kind,
  value,
  onChange,
  disabled = false,
}: {
  readonly kind: SettingKind;
  readonly value: Json | undefined;
  readonly onChange: (value: Json) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const textOf = useSettingValueText(kind);
  const off = disabled || value === undefined;
  if (kind.kind === "switch") {
    return <SwitchControl checked={value === true} onChange={onChange} disabled={off} />;
  }
  if (kind.kind === "number") {
    return <KindNumber kind={kind} value={value} onChange={onChange} disabled={off} />;
  }
  if (kind.kind === "own") {
    if (value === undefined) return null;
    const { options = [] } = kind;
    const chosen = options.findIndex((option) => sameValue(option.value, value));
    if (options.length === 0) return kind.control({ value, onChange, disabled: off });
    return (
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        <SelectControl
          value={chosen === -1 ? OWN : String(chosen)}
          options={[
            ...options.map(({ label }, place) => ({ value: String(place), label: m(label) })),
            { value: OWN, label: gt`Its own` },
          ]}
          onChange={(next) =>
            onChange(next === OWN ? ownStart(kind, value) : (options[Number(next)]?.value ?? null))
          }
          disabled={off}
        />
        {chosen === -1 ? kind.control({ value, onChange, disabled: off }) : null}
      </div>
    );
  }
  const index = kind.options.findIndex((option) => sameValue(option.value, value));
  return (
    <SelectControl
      value={index === -1 ? null : String(index)}
      placeholder={value === undefined ? "" : textOf(value)}
      options={kind.options.map(({ label }, place) => ({ value: String(place), label: m(label) }))}
      onChange={(place) => {
        const option = kind.options[Number(place)];
        if (option) onChange(option.value);
      }}
      disabled={off}
    />
  );
}

const OWN = "own";

const isOption = (kind: SettingKind, value: Json) =>
  kind.kind === "own" && kind.options?.some((option) => sameValue(option.value, value)) === true;

const ownStart = (kind: SettingKind, value: Json): Json =>
  kind.kind === "own" && isOption(kind, value) ? (kind.start?.() ?? value) : value;

/** Fixed values up to this many all have a column; more of them only while in use. */
const MOST_FIXED_COLUMNS = 4;

/** The values that always have a column, and those a new column can be picked from. */
export function columnChoices(kind: SettingKind): {
  readonly always: ReadonlyArray<Json>;
  readonly picks: ReadonlyArray<SettingChoice>;
} {
  if (kind.kind === "switch") return { always: [false, true], picks: [] };
  const options = kind.kind === "number" ? [] : (kind.options ?? []);
  return kind.kind === "choice" && options.length > MOST_FIXED_COLUMNS
    ? { always: [], picks: options }
    : { always: options.map(({ value }) => value), picks: [] };
}

/** What a new column starts with; null when it cannot be made now, as no model is known. */
export function columnStart(kind: SettingKind, inUse: ReadonlyArray<Json>): Json | undefined {
  if (kind.kind !== "own" || kind.start === undefined) return undefined;
  return kind.start() ?? inUse.find((value) => !isOption(kind, value)) ?? null;
}

/** The value in the head of a column: the setting's own control, or a name where it is fixed. */
export function ColumnValue({
  kind,
  value,
  start,
  onChange,
  places,
}: {
  readonly kind: SettingKind;
  /** Undefined in a new column. */
  readonly value: Json | undefined;
  readonly start: Json | undefined;
  readonly onChange: (value: Json) => void;
  readonly places: ReadonlyArray<EverywhereScope>;
}) {
  const textOf = useSettingValueText(kind);
  if (kind.kind === "number" && (value !== null || kind.none === undefined)) {
    return <KindNumber kind={kind} value={value} onChange={onChange} />;
  }
  if (kind.kind === "own" && (value === undefined || !isOption(kind, value))) {
    const shown = value ?? start ?? null;
    return (
      <>
        {kind.start === undefined && value !== undefined ? <span>{textOf(value)}</span> : null}
        {kind.control({ value: shown, onChange, disabled: false, places })}
      </>
    );
  }
  const text = value === undefined ? "" : textOf(value);
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="max-w-40 truncate" />}>{text}</TooltipTrigger>
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}
