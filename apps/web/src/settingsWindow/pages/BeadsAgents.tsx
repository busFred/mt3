import { useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsBookId } from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import { DECLINED_NOTES_INSTRUCTIONS } from "@t3tools/shared/declinedNotes";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { useEnvironmentSettings } from "~/hooks/useSettings";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  type BeadsMachine,
  type NotesProject,
  useBeadsBooks,
  useBeadsMachines,
  useNotesProjects,
} from "../beads/beadsData";
import { isDeclined, setDeclined } from "../beads/declinedNotes";
import { Problem } from "../beads/parts";
import { everywhereEntriesAtom } from "../everywhere/copyAtoms";
import { SelectControl, SwitchControl, ValueText } from "../ui/controls";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

interface Choice {
  readonly id: string;
  readonly name: string;
  readonly project: NotesProject | null;
  readonly book: BookRecord | null;
}

export default function BeadsAgents() {
  const gt = useGT();
  const machines = useBeadsMachines().filter(({ state }) => state === "on");
  const projects = useNotesProjects();
  const books = useBeadsBooks();
  const [chosen, setChosen] = useState<string | null>(null);
  const [chosenMachine, setMachine] = useState<EnvironmentId | null>(null);

  const choices: ReadonlyArray<Choice> = [
    ...projects.map((project) => ({
      id: project.id,
      name: project.name,
      project,
      book: project.book,
    })),
    ...books
      .filter(({ owner, gone }) => owner.kind !== "project" && gone === null)
      .map((book) => ({
        id: `book:${book.id}`,
        name:
          book.owner.kind === "group"
            ? gt`Group ${{ name: book.owner.name }}`
            : gt`Workspace ${{ name: book.owner.name }}`,
        project: null,
        book,
      })),
  ];
  const choice =
    choices.find(({ id }) => id === chosen) ??
    choices.find(({ book }) => book !== null) ??
    choices[0];
  const withSessions = machines.filter(
    ({ id }) =>
      choice?.project == null || choice.project.copies.some(({ machine }) => machine === id),
  );
  const machine = withSessions.find(({ id }) => id === chosenMachine) ?? withSessions[0];

  return (
    <Page id="beads-agents">
      <Section id="beads-agents-all">
        <Row
          name={gt`Agents in`}
          control={
            <SelectControl
              value={choice?.id ?? null}
              options={choices.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={setChosen}
              placeholder={gt`None`}
              disabled={choices.length === 0}
              className="w-52.5"
            />
          }
        />
        {withSessions.length > 1 ? (
          <Row
            name={gt`On the machine`}
            help={gt`The folder and the program can be others on each.`}
            control={
              <SelectControl
                value={machine?.id ?? null}
                options={withSessions.map(({ id, label }) => ({ value: id, label }))}
                onChange={setMachine}
                className="w-52.5"
              />
            }
          />
        ) : null}
        {choice?.project != null && choice.book === null ? (
          <OfferRow project={choice.project} />
        ) : null}
        <Row
          name={gt`They sign notes with`}
          help={gt`A session keeps it when it gets another name, so a note always leads back to it.`}
          control={<ValueText>{gt`The id of their session`}</ValueText>}
        />
      </Section>
      <Section title={<T>Told when a session starts</T>}>
        {choice === undefined || machine === undefined ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <T>No machine with a folder of this project is on.</T>
          </p>
        ) : (
          <Told choice={choice} machine={machine} />
        )}
      </Section>
    </Page>
  );
}

/** The answer to "Shall agents keep notes for it?", which a chat asks once. */
function OfferRow({ project }: { readonly project: NotesProject }) {
  const gt = useGT();
  const declined = useAtomValue(everywhereEntriesAtom, (entries) => isDeclined(entries, project));
  return (
    <Row
      name={gt`Offer notes`}
      help={gt`Off: no chat of this project asks about notes, and its agents are told to keep none.`}
      control={
        <SwitchControl checked={!declined} onChange={(isOn) => setDeclined(project, !isOn)} />
      }
    />
  );
}

function Told({
  choice: { project, book },
  machine,
}: {
  readonly choice: Choice;
  readonly machine: BeadsMachine;
}) {
  const gt = useGT();
  const keepsNotes = useBeadsBooks().length > 0;
  const { beadsNewProjects } = useEnvironmentSettings(machine.id);
  const declined = useAtomValue(
    everywhereEntriesAtom,
    (entries) => project !== null && isDeclined(entries, project),
  );
  const { overview } = machine;
  // The same conditions as `BeadsTold.withoutBook` on the server.
  const quiet =
    book !== null
      ? null
      : beadsNewProjects !== "ask"
        ? gt`Nothing. Projects without notes are left alone, as chosen under Projects.`
        : overview?.found.some((list) =>
              project?.copies.some(
                (copy) => copy.machine === machine.id && copy.projectId === list.projectId,
              ),
            )
          ? gt`Nothing. The project has notes of its own that mt3 does not use yet. They stand under Projects.`
          : overview?.bd === null && !keepsNotes
            ? gt`Nothing. The program bd (beads) is not on this machine.`
            : null;
  if (book === null && declined) return <ToldText text={DECLINED_NOTES_INSTRUCTIONS} />;
  return quiet === null ? (
    <Text
      // Another place or folder is another text.
      key={JSON.stringify([
        machine.id,
        book?.id,
        book?.place,
        book?.owner.name,
        overview?.bd?.path,
        overview?.books.find(({ bookId }) => bookId === book?.id)?.folder,
      ])}
      machine={machine.id}
      bookId={book?.id ?? null}
    />
  ) : (
    <p className="mt-2 text-sm text-muted-foreground">{quiet}</p>
  );
}

function Text({
  machine,
  bookId,
}: {
  readonly machine: EnvironmentId;
  readonly bookId: BeadsBookId | null;
}) {
  const m = useMessages();
  const told = useAtomCommand(beadsEnvironment.told, { reportFailure: false });
  const [answer, setAnswer] = useState<{ readonly text?: string; readonly problem?: string }>({});
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the text is made on the machine, which has to be asked
  useEffect(() => {
    let isLatest = true;
    void told({ environmentId: machine, input: { bookId } }).then((result) => {
      if (!isLatest) return;
      setAnswer(
        result._tag === "Success"
          ? { text: result.value.text }
          : { problem: atomCommandFailureMessage(result, m) },
      );
    });
    return () => {
      isLatest = false;
    };
  }, [told, machine, bookId, m]);
  return (
    <>
      {answer.text === undefined ? null : <ToldText text={answer.text} />}
      <Problem>{answer.problem}</Problem>
    </>
  );
}

const ToldText = ({ text }: { readonly text: string }) => (
  <>
    <pre className="mt-1 border border-border bg-card px-3 py-2 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
    <p className="mt-2 text-sm text-muted-foreground">
      <T>When its notes change, a session is told the new text with your next message.</T>
    </p>
  </>
);
