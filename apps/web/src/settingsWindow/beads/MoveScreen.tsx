import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { BeadsDatabaseName, type BeadsPlace, type BeadsStep } from "@t3tools/contracts/beads";
import { type BookRecord, changeBook, noteBook, noteServer } from "@t3tools/shared/beadsBooks";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { ButtonControl, SelectControl, TextControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { bookOnMachines, useBeadsMachines, useBeadsServers } from "./beadsData";
import { notesText, placeName, STEP_TEXTS } from "./beadsTexts";
import { Problem } from "./parts";
import { useGitPlace } from "./useGitPlace";
import { useMachinePlace } from "./useMachinePlace";
import { useServerPlace } from "./useServerPlace";

const isName = Schema.is(BeadsDatabaseName);

/** Takes the notes of a book to another place, with their history. */
export function MoveScreen({
  book,
  name,
  onDone,
}: {
  readonly book: BookRecord;
  readonly name: string;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const move = useAtomCommand(beadsEnvironment.move, { reportFailure: false });
  const sync = useAtomCommand(beadsEnvironment.sync, { reportFailure: false });
  const machines = useBeadsMachines();
  const servers = useBeadsServers();
  const from = book.place.kind;
  const [kind, setKind] = useState<BeadsPlace["kind"]>(from === "machine" ? "git" : "machine");
  const [database, setDatabase] = useState(book.database.replaceAll("_", "-"));
  const [old, setOld] = useState<"keep" | "delete">("keep");
  const [step, setStep] = useState<BeadsStep | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const all = bookOnMachines(book, machines);
  const ready = all.flatMap(({ machine, here }) =>
    here?.state === "ready" ? [{ id: machine.id, label: machine.label }] : [],
  );
  const counts = all.find(({ here }) => here?.counts)?.here?.counts;
  const input = { machines: ready, database };
  const ways = {
    machine: useMachinePlace(input),
    git: useGitPlace(input),
    server: useServerPlace(),
  };
  const { rows, draft } = ways[kind];
  // One machine gives its notes only to a place that both reach.
  const isNoWay = from === "machine" && kind === "machine";
  const serverFrom = book.place.kind === "server" ? servers.get(book.place.serverId) : undefined;
  const keeper = machines.find(({ id }) => id === serverFrom?.keeper);
  // The notes are copied from where they are.
  const at =
    "missing" in draft ? undefined : (ready.find(({ id }) => id === draft.at) ?? ready[0])?.id;
  const silent = all.filter(({ machine }) => !ready.some(({ id }) => id === machine.id));
  const missing = isNoWay
    ? gt`Notes cannot go straight from one machine to another. Move them to a Git repository or a server first, then from there to the other machine.`
    : ready.length === 0
      ? gt`No machine that has these notes is on.`
      : from === "server" && keeper?.state !== "on"
        ? keeper === undefined
          ? gt`The machine with the main key of ${{ server: serverFrom?.name ?? "" }} is not one of yours any more. Only it can stop all machines from writing.`
          : gt`${{ machine: keeper.label }} is not on. Only it can stop all machines from writing to ${{ server: serverFrom?.name ?? "" }}.`
        : !isName(database)
          ? gt`A name has small letters, digits and single dashes, begins with a letter and has at most 30.`
          : "missing" in draft
            ? draft.missing
            : null;

  const choose = (next: BeadsPlace["kind"]) => {
    setKind(next);
    setProblem(null);
  };
  const start = async () => {
    if ("missing" in draft || at === undefined) return;
    setProblem(null);
    setStep("checking");
    if (from === "git") {
      // What the others have not sent yet would reach the new place only later.
      for (const other of ready) {
        if (other.id === at) continue;
        const sent = await sync({
          environmentId: other.id,
          input: { request: { bookId: book.id }, onStep: setStep },
        });
        if (sent._tag !== "Success") {
          setStep(null);
          return setProblem(`${other.label}: ${atomCommandFailureMessage(sent, m)}`);
        }
        if (sent.value.conflicts > 0) {
          setStep(null);
          return setProblem(
            gt`${{ machine: other.label }} and another machine changed the same note, so it sent nothing. Choose one on the page of these notes first.`,
          );
        }
      }
    }
    const result = await move({
      environmentId: at,
      input: {
        request: { bookId: book.id, place: draft.place, database, old },
        onStep: setStep,
      },
    });
    setStep(null);
    if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    const { book: made, server } = result.value;
    const isNoted = changeEverywhereEntries((entries, now) => {
      const known =
        server === undefined ? entries : noteServer(entries, server.id, server.server, now);
      const next = noteBook(known, made, now);
      return draft.send
        ? changeBook(next, book.id, { fact: "send", value: draft.send }, now)
        : next;
    });
    if (isNoted) return onDone();
    setProblem(
      `${gt`The new place could not be noted, so agents use the old one again in about two minutes.`} ${
        made.place.kind === "git"
          ? gt`A copy of the notes stays in the repository ${{ url: made.place.url }}, which nothing uses. Delete it there if you do not want it.`
          : made.place.kind === "server"
            ? gt`A copy of the notes stays on the server as the database ${{ database }}, which nothing uses.`
            : gt`Nothing of the new place stays.`
      }`,
    );
  };

  const place = placeName(gt, book, machines, servers);
  const count = all.length;
  const kinds = [
    {
      value: "machine" as const,
      label: from === "machine" ? gt`On another machine` : gt`Only on one machine`,
    },
    { value: "git" as const, label: gt`In a Git repository` },
    { value: "server" as const, label: gt`On a server` },
  ];
  return (
    <SubScreen
      title={gt`Move the notes of ${{ name }}`}
      parentTitle={name}
      footer={
        <Button
          size="sm"
          variant="outline"
          disabled={missing !== null || step !== null}
          onClick={() => void start()}
        >
          <T>Move</T>
        </Button>
      }
    >
      <Section title={gt`From ${{ place }} to`}>
        <Row
          name={gt`Place`}
          control={
            <SelectControl
              value={kind}
              options={kinds.filter(
                ({ value }) => value !== "machine" || from !== "machine" || machines.length > 1,
              )}
              onChange={choose}
              className="w-52.5"
            />
          }
        />
        {isNoWay ? (
          <Row
            name={gt`Go there by way of`}
            control={
              <>
                <ButtonControl onClick={() => choose("git")}>
                  <T>A Git repository</T>
                </ButtonControl>
                <ButtonControl onClick={() => choose("server")}>
                  <T>A server</T>
                </ButtonControl>
              </>
            }
          />
        ) : (
          <>
            {rows}
            <Row
              name={gt`Database`}
              control={<TextControl value={database} onCommit={setDatabase} className="w-52.5" />}
            />
          </>
        )}
      </Section>
      {isNoWay ? null : (
        <>
          <Section title={<T>What happens</T>}>
            <Row
              name={gt`1. Agents stop writing notes`}
              help={gt`A note they write meanwhile is refused, and they are told to try again.`}
              control={<ValueText>{gt`they can read them all the time`}</ValueText>}
            />
            <Row
              name={
                counts
                  ? gt`2. All ${{ notes: notesText(gt, counts) }} are copied`
                  : gt`2. All notes are copied`
              }
              control={<ValueText>{gt`with their history`}</ValueText>}
            />
            <Row
              name={gt`3. Every note is compared`}
              control={<ValueText>{gt`one differs: nothing changes`}</ValueText>}
            />
            <Row
              name={gt`4. Agents go on in the new place`}
              control={
                kind === "machine" ? undefined : (
                  <ValueText>
                    {gt`${plural(
                      { count },
                      { one: part`${{ count }} machine`, other: part`${{ count }} machines` },
                    )}`}
                  </ValueText>
                )
              }
            />
            {from !== "git"
              ? null
              : silent.map(({ machine }) => (
                  <Row
                    key={machine.id}
                    name={gt`${{ machine: machine.label }} cannot be asked now`}
                    control={
                      <ValueText>
                        {kind === "machine"
                          ? gt`what it has not sent stays there, only to read`
                          : gt`what it has not sent follows when it is back`}
                      </ValueText>
                    }
                  />
                ))}
          </Section>
          <Section title={<T>Afterwards</T>}>
            <Row
              name={gt`Old notes on ${{ place }}`}
              help={from === "git" ? gt`The repository itself stays.` : undefined}
              control={
                from === "server" ? (
                  <ValueText>{gt`stay there, nobody writes there`}</ValueText>
                ) : (
                  <SelectControl
                    value={old}
                    options={[
                      { value: "keep", label: gt`Keep, nobody writes there` },
                      { value: "delete", label: gt`Delete once all is compared` },
                    ]}
                    onChange={setOld}
                    className="w-61 max-w-none"
                  />
                )
              }
            />
          </Section>
        </>
      )}
      <Problem>{step === null ? (problem ?? missing) : `${m(STEP_TEXTS[step])}…`}</Problem>
    </SubScreen>
  );
}
