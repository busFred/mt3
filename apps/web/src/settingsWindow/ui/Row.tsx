import { canDifferPerProject } from "@t3tools/shared/everywhereSettings";
import { T, useGT, useMessages } from "gt-react";
import { type ReactNode, use, useId } from "react";

import { HintRow } from "~/components/HintRow";
import { useOptionalSettingsScope } from "~/components/settings/SettingsScopeContext";
import { InfoTip } from "~/components/ui/info-tip";
import { cn } from "~/lib/utils";

import { ROW_BINDINGS, type RowBinding } from "../everywhere/rowBindings";
import { useDifferences } from "../everywhere/useDifferences";
import { useEverywhereSetting } from "../everywhere/useSettingPlaces";
import { type SettingId, settingDefinition, settingFitsThisComputer } from "../registry";
import type { SettingDefinition } from "../registry/types";
import { RowLabelContext } from "./rowLabel";
import { useSettingsSearch } from "../searchContext";
import { SectionOfOneMachine } from "./sectionMachine";
import { useSettingTarget } from "./settingTarget";

interface RowProps {
  /** Takes the name, help and indent from the registry. Rows made from data pass `name`. */
  readonly id?: SettingId;
  readonly name?: ReactNode;
  /** What the setting does: a hint when the mouse rests on the row. Overrides the registry's text. */
  readonly help?: ReactNode;
  /** What is true right now, such as a problem or an address: always visible below the name. */
  readonly status?: ReactNode;
  readonly control?: ReactNode;
  readonly indent?: boolean;
  /** The ⋯ button, in its own narrow column. */
  readonly more?: ReactNode;
  /** The line under the row, such as "Different for comsipp and pgx". */
  readonly note?: ReactNode;
  /** Puts a tall control, such as a text box or a list, below the name at full width. */
  readonly wide?: boolean;
  /** Another id links may name the row by, for a row the registry does not list. */
  readonly anchor?: string | undefined;
  /** Beside the name, such as a reset button. */
  readonly badge?: ReactNode;
  /** Full-width content below the row, such as a preview or a list. */
  readonly children?: ReactNode;
  /** The setting behind the row, for its ⋯; `ROW_BINDINGS` has those of rows without it. */
  readonly binding?: RowBinding | undefined;
}

/** One setting on one line: its name, its control, and what it does in a hint. */
export function Row({ id, binding, ...props }: RowProps) {
  const setting = id === undefined ? undefined : settingDefinition(id);
  const search = useSettingsSearch();
  const everywhere = useOptionalSettingsScope()?.everywhere?.ofOnePlace === false;
  const ofOneMachine = use(SectionOfOneMachine);
  if (setting !== undefined && !settingFitsThisComputer(setting)) return null;
  if (search && (id === undefined || !search.ids.has(id))) return null;
  const bound = binding ?? (id === undefined ? undefined : ROW_BINDINGS[id]);
  if (bound === undefined || !everywhere || ofOneMachine || props.more !== undefined) {
    return <VisibleRow {...props} setting={setting} />;
  }
  return <RowWithDifferences {...props} setting={setting} binding={bound} />;
}

function RowWithDifferences({
  binding,
  ...props
}: Omit<RowProps, "id" | "binding"> & {
  readonly setting: SettingDefinition | undefined;
  readonly binding: RowBinding;
}) {
  const m = useMessages();
  const { places, assign, standard } = useEverywhereSetting(binding.setting, binding.part);
  const { setting, name, note } = props;
  const differs = setting?.differs;
  const differences = useDifferences({
    name: setting === undefined ? (typeof name === "string" ? name : "") : m(setting.name),
    kind: binding.kind,
    places,
    standard,
    of:
      differs === "project" || differs === "computer"
        ? differs
        : [binding.setting].flat().every(canDifferPerProject)
          ? "project"
          : "machine",
    onAssign: assign,
  });
  return (
    <VisibleRow
      {...props}
      more={differences.more}
      note={
        note && differences.note ? (
          <>
            {note}
            <div>{differences.note}</div>
          </>
        ) : (
          (note ?? differences.note)
        )
      }
    />
  );
}

function VisibleRow({
  setting,
  name,
  help,
  status,
  control,
  indent: ownIndent,
  more,
  note,
  wide = false,
  anchor,
  badge,
  children,
}: Omit<RowProps, "id" | "binding"> & { readonly setting: SettingDefinition | undefined }) {
  const indent = ownIndent ?? setting?.indent === true;
  const m = useMessages();
  const nameId = useId();
  const helpId = useId();
  const gt = useGT();
  const targetRef = useSettingTarget(setting, anchor);
  const countRow = useSettingsSearch()?.countRow;
  const ofOneMachine = use(SectionOfOneMachine);
  const shownHelp = help ?? (setting?.help === undefined ? undefined : m(setting.help));
  return (
    <HintRow
      info={shownHelp}
      ref={countRow ?? targetRef}
      id={setting?.id ?? anchor}
      tabIndex={-1}
      data-slot="setting-row"
      className={cn(
        // Named for buttons that show on hover.
        "group/row @container/settings-row relative flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border py-1 outline-none",
        "min-h-8.75 pointer-coarse:min-h-11",
        // The mark of a row a link or search went to, drawn a little outside its text.
        "before:pointer-events-none before:absolute before:-inset-x-2 before:inset-y-0 before:rounded-xl data-marked:before:animate-settings-mark motion-reduce:data-marked:before:animate-none motion-reduce:data-marked:focus:before:ring-2 motion-reduce:data-marked:focus:before:ring-primary/70 motion-reduce:data-marked:focus:before:ring-inset",
        indent && "ps-6",
      )}
    >
      <div className="min-w-0 flex-1 basis-40 @max-lg/settings-row:basis-28">
        <div className="flex flex-wrap items-center gap-x-2">
          <h3 id={nameId} className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
            {name ?? (setting === undefined ? null : m(setting.name))}
          </h3>
          {setting?.differs === "never" && !ofOneMachine ? (
            <span className="rounded-sm border border-border px-1.5 text-2xs leading-4 whitespace-nowrap text-muted-foreground">
              <T>this computer only</T>
            </span>
          ) : null}
          {badge}
        </div>
        {status || shownHelp ? (
          <div id={helpId}>
            {status ? <p className="text-xs leading-4.25 text-muted-foreground">{status}</p> : null}
            {shownHelp ? <p className="sr-only">{shownHelp}</p> : null}
          </div>
        ) : null}
      </div>
      <RowLabelContext value={{ nameId, helpId: status || shownHelp ? helpId : undefined }}>
        {/* In a narrow row the ⋯ wraps with the control, not away from it. */}
        <div
          className={cn(
            "contents",
            !wide &&
              "@max-lg/settings-row:ms-auto @max-lg/settings-row:flex @max-lg/settings-row:max-w-full @max-lg/settings-row:min-w-0 @max-lg/settings-row:items-center @max-lg/settings-row:gap-x-3",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 items-center gap-2",
              wide
                ? "order-1 basis-full"
                : "max-w-[55%] justify-end @max-lg/settings-row:max-w-full",
            )}
          >
            {control}
          </div>
          {/* Each column is there only on a page that uses it, and then controls line up. */}
          <div className="hidden shrink-0 group-has-data-row-more/settings-page:flex pointer-coarse:group-has-data-row-info/settings-page:flex">
            <div
              data-row-more={more ? "" : undefined}
              className="hidden w-6 justify-center group-has-data-row-more/settings-page:flex"
            >
              {more}
            </div>
            <div
              data-row-info={shownHelp ? "" : undefined}
              className="hidden w-6 justify-center pointer-coarse:group-has-data-row-info/settings-page:flex"
            >
              {shownHelp ? <InfoTip label={gt`More about it`} info={shownHelp} /> : null}
            </div>
          </div>
        </div>
      </RowLabelContext>
      {note ? <div className="order-2 basis-full text-xs">{note}</div> : null}
      {children ? <div className="order-3 min-w-0 basis-full">{children}</div> : null}
    </HintRow>
  );
}
