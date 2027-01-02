import {
  appendBrowsePathSegment,
  ensureBrowseDirectoryPath,
} from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { FILESYSTEM_METADATA_BATCH_LIMIT } from "@t3tools/contracts/filesystem";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentQuery } from "~/state/query";

import { SelectControl } from "../ui/controls";
import { FolderRow } from "../ui/FolderRow";
import { ListRow } from "../ui/ListRow";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import type { BeadsMachine } from "./beadsData";

/** Names a folder with notes that no project leads to, on any machine that is on. */
export function FolderScreen({
  machines,
  onChosen,
}: {
  readonly machines: ReadonlyArray<BeadsMachine>;
  readonly onChosen: (machine: EnvironmentId, folder: string) => void;
}) {
  const gt = useGT();
  const on = machines.filter(({ state }) => state === "on");
  const [chosen, setChosen] = useState<string | null>(null);
  const [value, setValue] = useState("~/");
  const machine = on.find(({ id }) => id === chosen) ?? on[0];
  const { data } = useEnvironmentQuery(
    machine === undefined || value.trim() === ""
      ? null
      : filesystemEnvironment.browse({
          environmentId: machine.id,
          input: { partialPath: ensureBrowseDirectoryPath(value) },
        }),
  );
  // The listing has the whole path, also for one that begins with "~".
  const all =
    data === null
      ? []
      : [
          data.parentPath,
          ...data.entries.flatMap(({ name, fullPath }) => (name.startsWith(".") ? [] : [fullPath])),
        ];
  const folders = all.slice(0, FILESYSTEM_METADATA_BATCH_LIMIT);
  const lists = useEnvironmentQuery(
    machine === undefined || folders.length === 0
      ? null
      : filesystemEnvironment.getMetadata({
          environmentId: machine.id,
          input: {
            paths: folders.map(
              (folder) =>
                `${appendBrowsePathSegment(ensureBrowseDirectoryPath(folder), ".beads")}metadata.json`,
            ),
          },
        }),
  );
  const withNotes = folders.filter((_, index) => lists.data?.entries[index]?.kind === "file");
  return (
    <SubScreen
      title={gt`Notes in another folder`}
      help={gt`Go to a folder. The ones with notes are listed below it.`}
    >
      <Section title="">
        <Row
          name={gt`Machine`}
          control={
            <SelectControl
              value={machine?.id ?? null}
              options={on.map(({ id, label }) => ({ value: id, label }))}
              onChange={(next) => {
                setChosen(next);
                setValue("~/");
              }}
              placeholder={gt`None is on`}
              disabled={on.length === 0}
              className="w-52.5"
            />
          }
        />
        {machine === undefined ? null : (
          <FolderRow environmentId={machine.id} value={value} onChange={setValue} />
        )}
      </Section>
      <Section title={<T>With notes</T>}>
        {machine === undefined
          ? null
          : withNotes.map((folder) => (
              <ListRow
                key={folder}
                name={<span dir="ltr">{folder}</span>}
                onOpen={() => onChosen(machine.id, folder)}
              />
            ))}
        {withNotes.length === 0 && lists.data !== null ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {all.length > folders.length ? (
              <T>None seen. This folder holds too many to look into each: go into one.</T>
            ) : (
              <T>None in this folder or in the ones in it.</T>
            )}
          </p>
        ) : null}
      </Section>
    </SubScreen>
  );
}
