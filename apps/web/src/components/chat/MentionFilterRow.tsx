import {
  formatMentionFilter,
  type MentionFilter,
  type MentionKind,
} from "@t3tools/shared/composerTrigger";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ChevronDownIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Menu, MenuItem, MenuItemDetail, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { composerFloatingLayerProps } from "./composerEventScope";
import type { MentionMachine } from "./mentionMachines";

export const MENTION_KIND_LABELS: Record<MentionKind, string> = {
  file: msg("Files"),
  session: msg("Sessions"),
  project: msg("Projects"),
  model: msg("Models"),
};

export interface MentionFilterRowModel {
  readonly filter: MentionFilter;
  readonly kinds: ReadonlyArray<MentionKind>;
  readonly environmentId: EnvironmentId;
  /** Empty when there is no other machine to choose. */
  readonly machines: ReadonlyArray<MentionMachine>;
  readonly machine: MentionMachine | undefined;
}

/** The `@` query of the tab beside the shown one, around the end. */
export function mentionTabBeside({ filter, kinds }: MentionFilterRowModel, step: 1 | -1): string {
  const tabs = [null, ...kinds];
  const next = tabs[(tabs.indexOf(filter.kind) + step + tabs.length) % tabs.length] ?? null;
  const query = filter.stage === "search" ? filter.query : "";
  return formatMentionFilter({ kind: next, machine: null, query });
}

const tabClassName = (selected: boolean) =>
  cn(
    "flex h-full min-w-0 cursor-pointer items-center border-e border-t-2 border-e-(--chat-composer-attached-outline) px-3 text-sm outline-none",
    selected
      ? "border-t-primary bg-(--surface-raised) font-semibold text-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
      : "border-t-transparent font-medium text-muted-foreground hover:bg-(--surface-raised) forced-colors:border-t-0",
  );

/**
 * What the `@` menu lists and from which machine. It only rewrites the filter in the text, so
 * choosing here and typing `@:file{…}` are one thing.
 */
export function MentionFilterRow(
  props: MentionFilterRowModel & {
    readonly onQuery: (query: string) => void;
    readonly onRefocus: () => void;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const { filter, machines, machine, environmentId, onQuery, onRefocus } = props;
  const query = filter.stage === "search" ? filter.query : "";
  const shownMachine = machine ?? machines[0];
  const isElsewhere = machine !== undefined && machine.environmentId !== environmentId;
  const tab = (kind: MentionKind | null, label: string, hint: string) => {
    const selected = filter.kind === kind;
    return (
      <SharedTooltipTrigger
        key={kind}
        label={hint}
        render={
          <button
            type="button"
            role="tab"
            tabIndex={-1}
            aria-selected={selected}
            data-mention-filter-tab=""
            className={tabClassName(selected)}
            onClick={() => onQuery(formatMentionFilter({ kind, machine: null, query }))}
          />
        }
      >
        <span className="min-w-0 truncate">{label}</span>
      </SharedTooltipTrigger>
    );
  };
  return (
    <div
      data-mention-filter-row=""
      className="flex h-8 shrink-0 items-center border-b border-b-(--chat-composer-attached-outline)"
      // Keeps the focus and the caret in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        role="tablist"
        aria-label={gt`What the list shows`}
        className="flex h-full min-w-0 flex-1"
      >
        {tab(null, gt({ context: "every kind of result" })`All`, gt`Everything`)}
        {props.kinds.map((kind) =>
          tab(kind, messages(MENTION_KIND_LABELS[kind]), gt`Or type ${{ filter: `@:${kind}` }}`),
        )}
      </div>
      {shownMachine && machines.length > 0 ? (
        <Menu>
          <SharedTooltipTrigger
            label={gt`Search the files of another machine, or type ${{ filter: "@:file{" }}`}
            render={
              <MenuTrigger
                render={
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={gt`Machine: ${{ machine: shownMachine.name }}`}
                    aria-pressed={isElsewhere}
                    data-mention-filter-tab=""
                    className={cn(
                      tabClassName(isElsewhere),
                      "max-w-[45%] gap-1.5 border-e-0 border-s border-s-(--chat-composer-attached-outline)",
                    )}
                  />
                }
              />
            }
          >
            <EnvironmentMachineIcon
              aria-hidden
              kind={shownMachine.kind}
              className="size-3.5 shrink-0"
            />
            <span dir="auto" className="min-w-0 truncate">
              {shownMachine.name}
            </span>
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
          </SharedTooltipTrigger>
          <MenuPopup
            {...composerFloatingLayerProps}
            align="end"
            className="max-w-md"
            finalFocus={() => {
              onRefocus();
              return false;
            }}
          >
            {machines.map(({ environmentId: id, name, kind, connected, cwd }) => (
              <MenuItem
                key={id}
                disabled={!connected}
                onClick={() =>
                  onQuery(
                    formatMentionFilter({
                      kind: "file",
                      machine: id === environmentId ? null : name,
                      query,
                    }),
                  )
                }
              >
                <EnvironmentMachineIcon aria-hidden kind={kind} />
                <MenuItemLabel dir="auto">
                  {id === shownMachine.environmentId ? <b>{name}</b> : name}
                </MenuItemLabel>
                <MenuItemDetail>
                  {!connected ? (
                    <T>not connected</T>
                  ) : id === environmentId ? (
                    <T>this chat's machine</T>
                  ) : cwd === null ? (
                    <T>project not there</T>
                  ) : null}
                </MenuItemDetail>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}
