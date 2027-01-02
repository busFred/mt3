import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsCounts, BeadsFoundList, BeadsOwner } from "@t3tools/contracts/beads";
import { beadsBookId, noteBook, noteServer } from "@t3tools/shared/beadsBooks";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import type { SettingsWindowTarget } from "../link";
import { SelectControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { type BeadsMachine, type NotesProject, ownerOf, useBeadsBooks } from "./beadsData";
import { notesText } from "./beadsTexts";
import { notesOfPlace, useNotesOwners } from "./notesOwners";
import { Named, Problem } from "./parts";

export interface ListToUse extends Pick<BeadsFoundList, "folder" | "projectId" | "prefix"> {
  readonly kind: BeadsFoundList["kind"] | null;
  /** Null when `bd` could not read them, undefined when nobody looked yet. */
  readonly counts: BeadsCounts | null | undefined;
}

/** In a folder the user named. What is in it is read only once it is somebody's. */
export const listIn = (folder: string): ListToUse => ({
  folder,
  projectId: null,
  prefix: null,
  kind: null,
  counts: undefined,
});

/** A project's own name, or the last two folders of a list that is somewhere else. */
export const foundName = (
  { folder, projectId }: Pick<ListToUse, "folder" | "projectId">,
  machine: BeadsMachine,
  projects: ReadonlyArray<NotesProject>,
): string =>
  projects.find(({ copies }) =>
    copies.some((copy) => copy.machine === machine.id && copy.projectId === projectId),
  )?.name ?? folder.split(/[/\\]/).filter(Boolean).slice(-2).join("/");

interface Choice {
  readonly value: string;
  readonly name: string;
  readonly kind: BeadsOwner["kind"];
  readonly owner: BeadsOwner;
  /** Where its notes stand in Settings. */
  readonly place: SettingsWindowTarget;
}

/** Notes that are there already. They are used as they are, never made anew. */
export function FoundScreen({
  list,
  machine,
  projects,
  parentTitle,
  onDone,
}: {
  readonly list: ListToUse;
  readonly machine: BeadsMachine;
  readonly projects: ReadonlyArray<NotesProject>;
  readonly parentTitle: string | undefined;
  readonly onDone: (place: SettingsWindowTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const takeOver = useAtomCommand(beadsEnvironment.takeOver, { reportFailure: false });
  const books = useBeadsBooks();
  const shared = useNotesOwners().filter(
    ({ owner }) => !books.some(({ id }) => id === beadsBookId(owner)),
  );
  const choices: ReadonlyArray<Choice> = [
    ...projects
      .filter(
        ({ book, copies }) => book === null && copies.some((copy) => copy.machine === machine.id),
      )
      .map((project) => ({
        value: `project ${project.id}`,
        name: project.name,
        kind: "project" as const,
        owner: ownerOf(project, machine.id),
        place: {
          page: "beads-projects" as const,
          screens: [{ name: "project", item: project.id }],
        },
      })),
    ...shared.map(({ owner }) => ({
      value: `${owner.kind} ${owner.id}`,
      name: owner.name,
      kind: owner.kind,
      owner,
      place: notesOfPlace(owner),
    })),
  ];
  const own = projects.find(({ copies }) =>
    copies.some((copy) => copy.machine === machine.id && copy.projectId === list.projectId),
  );
  const [chosen, setChosen] = useState(own === undefined ? null : `project ${own.id}`);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const choice = choices.find(({ value }) => value === chosen);

  const start = async () => {
    if (choice === undefined) return;
    setProblem(null);
    setBusy(true);
    const result = await takeOver({
      environmentId: machine.id,
      input: { owner: choice.owner, folder: list.folder },
    });
    setBusy(false);
    if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    const { book, server } = result.value;
    const isNoted = changeEverywhereEntries((entries, now) =>
      noteBook(
        server === undefined ? entries : noteServer(entries, server.id, server.server, now),
        book,
        now,
      ),
    );
    if (isNoted) onDone(choice.place);
  };

  return (
    <SubScreen
      title={foundName(list, machine, projects)}
      parentTitle={parentTitle}
      footer={
        <Button
          size="sm"
          variant="outline"
          disabled={choice === undefined || isBusy}
          onClick={() => void start()}
        >
          <T>Use these notes</T>
        </Button>
      }
    >
      <Section title={<T>What is there</T>}>
        <Row name={gt`Machine`} control={<ValueText>{machine.label}</ValueText>} />
        <Row
          name={gt`Folder`}
          control={
            <ValueText>
              <span dir="ltr">{list.folder}</span>
            </ValueText>
          }
        />
        {list.counts === undefined ? null : (
          <Row
            name={gt`Notes`}
            control={
              <ValueText>
                {list.counts === null ? gt`bd cannot read them` : notesText(gt, list.counts)}
              </ValueText>
            }
          />
        )}
        {list.kind === "server" ? (
          <Row
            name={gt`Key of their server`}
            control={<ValueText>{gt`the one in this folder`}</ValueText>}
          />
        ) : null}
        {list.prefix === null ? null : (
          <Row
            name={gt`Notes are called`}
            control={<ValueText>{`${list.prefix}-a3f2`}</ValueText>}
          />
        )}
      </Section>
      <Section title={<T>Use them for</T>}>
        <Row
          name={gt`Project, group or workspace`}
          help={gt`The notes stay where they are, and nothing in them is changed. Notes on the disk of one machine are only for sessions there.`}
          control={
            <SelectControl
              value={choice?.value ?? null}
              options={choices.map(({ value, name, kind }) => ({
                value,
                label: (
                  <Named
                    name={name}
                    tag={
                      kind === "project" ? undefined : kind === "group" ? gt`Group` : gt`Workspace`
                    }
                  />
                ),
              }))}
              onChange={setChosen}
              placeholder={gt`Choose one`}
              disabled={choices.length === 0}
              className="w-52.5"
            />
          }
        />
      </Section>
      <Problem>
        {problem ?? (choices.length === 0 ? gt`All of them have notes already.` : null)}
      </Problem>
    </SubScreen>
  );
}
