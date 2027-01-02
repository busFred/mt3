import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsFoundList } from "@t3tools/contracts/beads";
import { noteBook, noteServer } from "@t3tools/shared/beadsBooks";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { SelectControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { type BeadsMachine, type NotesProject, ownerOf } from "./beadsData";
import { notesText } from "./beadsTexts";
import { Problem } from "./parts";

/** A project's own name, or the last two folders of a list that is somewhere else. */
export const foundName = (
  { folder, projectId }: BeadsFoundList,
  machine: BeadsMachine,
  projects: ReadonlyArray<NotesProject>,
): string =>
  projects.find(({ copies }) =>
    copies.some((copy) => copy.machine === machine.id && copy.projectId === projectId),
  )?.name ?? folder.split(/[/\\]/).filter(Boolean).slice(-2).join("/");

/** Notes that are there already. They are used as they are, never made anew. */
export function FoundScreen({
  list,
  machine,
  projects,
  onDone,
}: {
  readonly list: BeadsFoundList;
  readonly machine: BeadsMachine;
  readonly projects: ReadonlyArray<NotesProject>;
  readonly onDone: (project: NotesProject) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const takeOver = useAtomCommand(beadsEnvironment.takeOver, { reportFailure: false });
  const isOn = (project: NotesProject) =>
    project.copies.some((copy) => copy.machine === machine.id);
  const free = projects.filter((project) => project.book === null && isOn(project));
  const own = free.find(({ copies }) =>
    copies.some((copy) => copy.machine === machine.id && copy.projectId === list.projectId),
  );
  const [chosen, setChosen] = useState(own?.id ?? null);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const project = free.find(({ id }) => id === chosen);

  const start = async () => {
    if (project === undefined) return;
    setProblem(null);
    setBusy(true);
    const result = await takeOver({
      environmentId: machine.id,
      input: { owner: ownerOf(project, machine.id), folder: list.folder },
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
    if (isNoted) onDone(project);
  };

  return (
    <SubScreen
      title={foundName(list, machine, projects)}
      footer={
        <Button
          size="sm"
          variant="outline"
          disabled={project === undefined || isBusy}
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
        <Row
          name={gt`Notes`}
          control={
            <ValueText>
              {list.counts === null ? gt`bd cannot read them` : notesText(gt, list.counts)}
            </ValueText>
          }
        />
        {list.prefix === null ? null : (
          <Row
            name={gt`Notes are called`}
            control={<ValueText>{`${list.prefix}-a3f2`}</ValueText>}
          />
        )}
      </Section>
      <Section title={<T>Use them for</T>}>
        <Row
          name={gt`Project`}
          help={gt`The notes stay where they are, and nothing in them is changed.`}
          control={
            <SelectControl
              value={project?.id ?? null}
              options={free.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={setChosen}
              placeholder={gt`Choose one`}
              disabled={free.length === 0}
              className="w-52.5"
            />
          }
        />
      </Section>
      <Problem>{problem}</Problem>
    </SubScreen>
  );
}
