import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
} from "@t3tools/client-runtime/state/filesystem";
import { appendBrowsePathSegment } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { FolderIcon } from "lucide-react";

import { getEnvironmentBrowsePlatform } from "~/components/CommandPalette.logic";
import { Input } from "~/components/ui/input";
import { useEnvironment } from "~/state/environments";
import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";

import { ButtonControl } from "./controls";
import { Row } from "./Row";

const MAX_FOLDERS_SHOWN = 100;

/** A folder on any of the user's machines, typed or chosen from a list. */
export function FolderRow({
  environmentId,
  value,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const machine = useEnvironment(environmentId);
  const platform = getEnvironmentBrowsePlatform(machine?.serverConfig?.environment.platform.os);
  const browse = getFilesystemBrowsePath(value, platform, true);
  const query = useEnvironmentQuery(
    browse.isBrowsing && browse.directoryPath.length > 0
      ? filesystemEnvironment.browse({
          environmentId,
          input: { partialPath: browse.directoryPath },
        })
      : null,
  );
  const { visibleEntries } = filterFilesystemBrowseEntries(
    query.data?.entries ?? [],
    browse.filterQuery,
  );
  const more = visibleEntries.length - MAX_FOLDERS_SHOWN;
  return (
    <Row
      wide
      name={<T>Folder</T>}
      help={
        <T>
          On <Var>{machine?.label ?? ""}</Var>. Type a path or choose one below.
        </T>
      }
      control={
        <div className="w-full">
          <div className="flex gap-2">
            <Input
              size="sm"
              font="mono"
              className="min-w-0 flex-1"
              aria-label={gt`Folder`}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onChange={(event) => onChange(event.currentTarget.value)}
            />
            <ButtonControl
              disabled={!browse.canBrowseUp || browse.parentPath === null}
              onClick={() => browse.parentPath !== null && onChange(browse.parentPath)}
            >
              <T context="go to the folder above">Up</T>
            </ButtonControl>
          </div>
          <div className="mt-2 h-56 overflow-y-auto rounded-md border border-border p-1">
            {visibleEntries.slice(0, MAX_FOLDERS_SHOWN).map((entry) => (
              <button
                key={entry.fullPath}
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start text-sm outline-none hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset finger:min-h-11"
                onClick={() => onChange(appendBrowsePathSegment(browse.directoryPath, entry.name))}
              >
                <FolderIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{entry.name}</span>
              </button>
            ))}
            {query.error !== null || more > 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">
                {query.error ?? (
                  <T>
                    <Var>{more}</Var> more. Keep typing to find one.
                  </T>
                )}
              </p>
            ) : null}
          </div>
        </div>
      }
    />
  );
}
