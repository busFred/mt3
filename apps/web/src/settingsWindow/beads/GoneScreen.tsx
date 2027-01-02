import { useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { type BookRecord, bookOfProject, changeBook, dropBook } from "@t3tools/shared/beadsBooks";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { formatBytes } from "~/lib/formatBytes";
import { ensureLocalApi } from "~/localApi";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries, everywhereLoadedAtom } from "../everywhere/everywhereStore";
import { ButtonControl, ValueText } from "../ui/controls";
import { ListRow } from "../ui/ListRow";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { bookOnMachines, useBeadsBooks, useBeadsMachines, useNotesProjects } from "./beadsData";
import { giveNotes, type GoneRead, readGoneNotes, silentMachines } from "./goneNotes";
import { Named, Problem } from "./parts";

/** The notes of a group or workspace that is gone: who gets them, and what stays. */
export function GoneScreen({
  book,
  onDeleted,
}: {
  readonly book: BookRecord;
  readonly onDeleted: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const deleteOld = useAtomCommand(beadsEnvironment.deleteOld, { reportFailure: false });
  const isLoaded = useAtomValue(everywhereLoadedAtom);
  const machines = useBeadsMachines();
  const projects = useNotesProjects();
  const books = useBeadsBooks();
  const [read, setRead] = useState<ReadonlyArray<GoneRead> | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const all = bookOnMachines(book, machines);
  const look = () => readGoneNotes(book, machines, m);
  const show = (answer: Awaited<ReturnType<typeof look>>) => {
    setRead(answer.read);
    if (answer.problem !== null) setProblem(answer.problem);
  };
  const lookNow = useEffectEvent(look);
  const showNow = useEffectEvent(show);
  const ready = all
    .filter(({ here }) => here?.state === "ready")
    .map(({ machine }) => machine.id)
    .join();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks each machine what its sessions wrote, once it says that it has the notes
  useEffect(() => {
    if (ready === "") return;
    let isCurrent = true;
    void lookNow().then((answer) => {
      if (isCurrent) showNow(answer);
    });
    return () => {
      isCurrent = false;
    };
  }, [ready]);

  const rows = (read ?? []).flatMap(({ machine, notes }) =>
    notes.projects.map(({ projectId, sessions, open, facts }) => {
      const project = projects.find(({ copies }) =>
        copies.some((copy) => copy.machine === machine.id && copy.projectId === projectId),
      );
      const copy = project?.copies.find((one) => one.machine === machine.id);
      const hasNotes =
        copy !== undefined &&
        bookOfProject(books, { machineId: machine.id, projectId, key: copy.key }) !== null;
      return {
        key: `${machine.id}|${projectId}`,
        name: project?.name ?? projectId,
        sessions: sessions.join(", "),
        open,
        facts,
        hasNotes,
      };
    }),
  );
  const counts = all.find(({ here }) => here?.counts)?.here?.counts ?? null;
  const finished = read?.[0]?.notes.finished ?? 0;
  const links = (read ?? []).reduce((sum, { notes }) => sum + notes.links, 0);
  const going = rows.reduce((sum, { open, facts }) => sum + open + facts, 0);
  const isAnswered = book.gone === "given" || book.gone === "kept";
  // After a part was given the rest counts the given ones too, and says less than it seems.
  const unknown =
    counts === null || book.gone === "given" || read === null
      ? 0
      : Math.max(0, counts.entries + counts.facts - finished - going);
  const silent = silentMachines(book, machines);
  const bytes = all.reduce((sum, { here }) => sum + (here?.bytes ?? 0), 0);

  const give = async () => {
    setProblem(null);
    setBusy(true);
    // From here on the notes wait here, also when this window closes now.
    if (book.gone === null) note("ask");
    const given = await giveNotes(book, machines, m);
    show(await look());
    setBusy(false);
    if (given.state === "failed") setProblem(given.problem);
  };
  const note = (value: "ask" | "kept") =>
    void changeEverywhereEntries((entries, now) =>
      changeBook(entries, book.id, { fact: "gone", value }, now),
    );
  const remove = async () => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      [
        gt`Delete the old notes of ${{ name: book.owner.name }}?`,
        gt`What no project got is lost. This cannot be taken back.`,
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setProblem(null);
    setBusy(true);
    for (const { machine, here } of all) {
      if (machine.state !== "on" || here?.folder == null) continue;
      const result = await deleteOld({
        environmentId: machine.id,
        input: { bookId: book.id, folder: here.folder },
      });
      if (result._tag !== "Success") {
        setBusy(false);
        return setProblem(`${machine.label}: ${atomCommandFailureMessage(result, m)}`);
      }
    }
    setBusy(false);
    if (changeEverywhereEntries((entries, now) => dropBook(entries, book.id, now))) onDeleted();
  };

  const isGroup = book.owner.kind === "group";
  const canDelete = isAnswered && book.place.kind !== "server";
  return (
    <SubScreen
      title={book.owner.name}
      footer={
        <>
          {going > 0 ? (
            <Button
              size="sm"
              variant="outline"
              disabled={isBusy || !rows.some(({ hasNotes }) => hasNotes)}
              onClick={() => void give()}
            >
              <T>Give to the projects</T>
            </Button>
          ) : null}
          {isAnswered ? null : (
            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => note("kept")}>
              <T>Keep, only to read</T>
            </Button>
          )}
        </>
      }
    >
      <ListRow
        name={
          <Named
            name={isGroup ? gt`The group is gone` : gt`The workspace is gone`}
            dot="off"
            tag={isGroup ? gt`Group` : gt`Workspace`}
          />
        }
        detail={gt`its sessions use their projects' notes`}
      />
      {rows.length === 0 ? null : (
        <Section title={<T>Open notes and saved facts, by the session that wrote them</T>}>
          {rows.map(({ key, name, sessions, open, facts, hasNotes }) => (
            <Row
              key={key}
              name={name}
              status={
                hasNotes
                  ? sessions
                  : gt`${{ sessions }}. This project has no notes, so these wait here. Set some up under Projects.`
              }
              control={
                <ValueText>
                  {gt`${{ open }} open, ${plural(
                    { count: facts },
                    { one: part`${{ count: facts }} fact`, other: part`${{ count: facts }} facts` },
                  )}`}
                </ValueText>
              }
            />
          ))}
        </Section>
      )}
      <Section title={<T>What stays behind</T>}>
        <Row
          name={gt`${plural(
            { count: finished },
            {
              one: part`${{ count: finished }} finished note`,
              other: part`${{ count: finished }} finished notes`,
            },
          )}`}
          control={<ValueText>{gt`only to read`}</ValueText>}
        />
        {unknown === 0 ? null : (
          <Row
            name={gt`${plural(
              { count: unknown },
              {
                one: part`${{ count: unknown }} note, its session is not known`,
                other: part`${{ count: unknown }} notes, their sessions are not known`,
              },
            )}`}
            help={gt`Such as one written outside mt3, or by two sessions of the same name.`}
            control={<ValueText>{gt`only to read`}</ValueText>}
          />
        )}
        {links === 0 ? null : (
          <Row
            name={gt`Links between notes of two projects`}
            help={gt`The note then says in words what it was linked to. So does one linked to a finished note.`}
            control={<ValueText>{gt`${{ count: links }}, in plain text`}</ValueText>}
          />
        )}
        {silent.map(({ id, label }) => (
          <Row
            key={id}
            name={gt`Notes of sessions on ${{ machine: label }}`}
            control={<ValueText>{gt`wait until it can be asked`}</ValueText>}
          />
        ))}
      </Section>
      <Section title={<T>The old notes</T>}>
        <Row
          name={book.place.kind === "server" ? gt`On the server` : formatBytes(bytes)}
          help={book.place.kind === "git" ? gt`The repository itself stays.` : undefined}
          control={
            canDelete ? (
              <ButtonControl disabled={isBusy || !isLoaded} onClick={() => void remove()}>
                <T>Delete</T>
              </ButtonControl>
            ) : (
              <ValueText>{gt`can be deleted once you chose`}</ValueText>
            )
          }
        />
      </Section>
      <Problem>{isBusy ? gt`Working…` : problem}</Problem>
    </SubScreen>
  );
}
