import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { RepositoryFilter } from "@t3tools/contracts/repositoryFilter";
import { part, plural, useGT } from "gt-react";
import { GitBranchIcon, LayersIcon, UserRoundIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { textDirection } from "~/textDirection";
import { matchesIssueFilterQuery } from "../issue/IssueListFilterPickers.logic";
import { Button } from "../ui/button";
import {
  MenuCheckboxItem,
  MenuItem,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import {
  isRepositoryPicked,
  toggleRepository,
  type RepositoryChoice,
} from "./repositoryFilter.logic";

const SEARCH_THRESHOLD = 8;

interface RepositoryFilterProps {
  readonly value: RepositoryFilter | undefined;
  readonly choices: ReadonlyArray<RepositoryChoice>;
  readonly onChange: (value: RepositoryFilter | undefined) => void;
}

function useFilterText({ value, choices }: Omit<RepositoryFilterProps, "onChange">) {
  const gt = useGT();
  if (value === undefined) return gt({ context: "repository filter" })`All`;
  if (value === "own") return gt({ context: "repository filter" })`My own`;
  if (value.length === 1)
    return choices.find((choice) => choice.key === value[0])?.label ?? value[0]!;
  return gt`${plural(
    { count: value.length },
    {
      one: part`${{ count: value.length }} selected`,
      other: part`${{ count: value.length }} selected`,
    },
  )}`;
}

/** The "Repositories" entry of a list's Filters menu. */
export function RepositoryFilterSubmenu(props: RepositoryFilterProps) {
  const gt = useGT();
  const text = useFilterText(props);
  if (props.choices.length === 0 && props.value === undefined) return null;
  const submenu = (
    <MenuSub>
      <MenuSubTrigger>
        <GitBranchIcon aria-hidden className="size-3.5" />
        <span className="flex-1">{gt`Repositories`}</span>
        <span className="min-w-0 max-w-32 truncate text-xs text-muted-foreground">{text}</span>
      </MenuSubTrigger>
      <MenuSubPopup>
        <RepositoryChoices {...props} />
      </MenuSubPopup>
    </MenuSub>
  );
  // A searchable submenu needs its own filter scope.
  return props.choices.length > SEARCH_THRESHOLD ? (
    <MenuPrimitive.FilterProvider filter={null}>{submenu}</MenuPrimitive.FilterProvider>
  ) : (
    submenu
  );
}

function RepositoryChoices({ value, choices, onChange }: RepositoryFilterProps) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = choices.filter((choice) => matchesIssueFilterQuery(needle, choice.label));
  const items = (
    <>
      <MenuCheckboxItem checked={value === undefined} onCheckedChange={() => onChange(undefined)}>
        <span className="flex min-w-0 items-center gap-2">
          <LayersIcon aria-hidden className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">
            {gt({ context: "repository filter" })`All`}
          </span>
        </span>
      </MenuCheckboxItem>
      <MenuCheckboxItem
        checked={value === "own"}
        onCheckedChange={(own) => onChange(own ? "own" : undefined)}
      >
        <span className="flex min-w-0 items-center gap-2">
          <UserRoundIcon aria-hidden className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">
            {gt({ context: "repository filter" })`My own`}
          </span>
          <span className="shrink-0 ps-4 text-xs text-muted-foreground">{gt`without originals`}</span>
        </span>
      </MenuCheckboxItem>
      <MenuSeparator />
      {visible.length === 0 ? <MenuItem disabled>{gt`No matching repositories.`}</MenuItem> : null}
      {visible.map((choice) => (
        <MenuCheckboxItem
          key={choice.key}
          checked={isRepositoryPicked(value, choice)}
          onCheckedChange={() => onChange(toggleRepository(value, choice.key, choices))}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate" dir={textDirection(choice.label)}>
              {choice.label}
            </span>
            {choice.original ? (
              <span className="shrink-0 ps-4 text-xs text-muted-foreground">
                {gt({ context: "the repository a fork was made from" })`original`}
              </span>
            ) : null}
          </span>
        </MenuCheckboxItem>
      ))}
    </>
  );
  if (choices.length <= SEARCH_THRESHOLD) return items;
  return (
    <>
      <MenuSearchInput
        autoFocus
        render={<MenuPrimitive.Input />}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder={gt`Search repositories`}
        aria-label={gt`Search repositories`}
      />
      <MenuPrimitive.List>{items}</MenuPrimitive.List>
    </>
  );
}

/** Says above the list that repositories are left out, and takes the filter off. */
export function RepositoryFilterChip(props: RepositoryFilterProps) {
  const gt = useGT();
  const text = useFilterText(props);
  if (props.value === undefined) return null;
  const shown =
    props.value === "own" ? gt({ context: "repository filter, in a sentence" })`my own` : text;
  return (
    <Button
      size="xs"
      variant="outline"
      className="max-w-full self-start"
      aria-label={gt`Repositories: ${{ shown }}. Show all repositories`}
      onClick={() => props.onChange(undefined)}
    >
      <span className="min-w-0 truncate">{gt`Repositories: ${{ shown }}`}</span>
      <XIcon aria-hidden />
    </Button>
  );
}
