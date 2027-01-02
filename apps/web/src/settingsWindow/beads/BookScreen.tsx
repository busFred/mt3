import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { type BookRecord, changeBook, dropBook, takesPart } from "@t3tools/shared/beadsBooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatBytes } from "~/lib/formatBytes";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { ButtonControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { TickRow } from "../ui/TickRow";
import { bookOnMachines, useBeadsMachines, useBeadsServers } from "./beadsData";
import { notesText, placeName } from "./beadsTexts";
import { ConflictsSection } from "./ConflictsSection";
import { GitBookRows } from "./GitBookRows";
import { KeySection } from "./KeySection";
import { MoveButton } from "./MoveButton";
import { Problem } from "./parts";

/** One book: where its notes are, who takes part, and letting go of it. */
export function BookScreen({
  book,
  name,
  parentTitle,
  hasFolder,
  onStopped,
}: {
  readonly book: BookRecord;
  readonly name: string;
  readonly parentTitle?: string;
  readonly hasFolder: (machine: EnvironmentId) => boolean;
  readonly onStopped: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const stop = useAtomCommand(beadsEnvironment.stop, { reportFailure: false });
  const machines = useBeadsMachines();
  const servers = useBeadsServers();
  const [isStopping, setStopping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const all = bookOnMachines(book, machines);
  const here = all.find(({ here }) => here?.state === "ready")?.here;
  const bytes = here?.bytes ?? null;
  const troubles = all.flatMap(({ machine, here }) =>
    here?.state === "trouble" ? [`${machine.label}: ${here.problem ?? ""}`] : [],
  );

  const letGo = async () => {
    setProblem(null);
    setStopping(true);
    for (const { machine } of all) {
      if (machine.state !== "on") continue;
      const result = await stop({ environmentId: machine.id, input: { bookId: book.id } });
      if (result._tag !== "Success") {
        setStopping(false);
        return setProblem(`${machine.label}: ${atomCommandFailureMessage(result, m)}`);
      }
    }
    setStopping(false);
    if (changeEverywhereEntries((entries, now) => dropBook(entries, book.id, now))) onStopped();
  };

  return (
    <SubScreen title={name} parentTitle={parentTitle}>
      <ConflictsSection book={book} />
      <Section title={<T>Where the notes are</T>}>
        <Row
          name={placeName(gt, book, machines, servers)}
          help={here?.folder ? gt`In ${{ folder: here.folder }}` : undefined}
          status={troubles.length > 0 ? troubles.join("\n") : undefined}
          control={<MoveButton book={book} />}
        />
        <GitBookRows book={book} />
        <Row name={gt`Database`} control={<ValueText>{book.database}</ValueText>} />
        {here?.counts ? (
          <Row
            name={gt`Notes`}
            help={gt`Entries, finished ones too, and saved facts.`}
            control={<ValueText>{notesText(gt, here.counts)}</ValueText>}
          />
        ) : null}
        {bytes === null ? null : (
          <Row name={gt`Size`} control={<ValueText>{formatBytes(bytes)}</ValueText>} />
        )}
        <Row name={gt`Notes are called`} control={<ValueText>{`${book.prefix}-a3f2`}</ValueText>} />
      </Section>
      <KeySection book={book} />
      {book.place.kind === "machine" ? null : (
        <Section title={<T>Machines</T>}>
          {machines.map(({ id, label, state }) => {
            const isPossible = hasFolder(id);
            const said = all.find(({ machine }) => machine.id === id)?.here?.state;
            return (
              <TickRow
                key={id}
                name={label}
                checked={isPossible && takesPart(book, id)}
                disabled={!isPossible}
                detail={
                  !isPossible
                    ? gt`has no folder of this project`
                    : state === "off"
                      ? gt`off`
                      : state === "tooOld"
                        ? gt`needs an update of mt3`
                        : said === "ready"
                          ? gt`connected`
                          : said === "missing"
                            ? gt`not connected yet`
                            : undefined
                }
                onChange={(checked) =>
                  void changeEverywhereEntries((entries, now) => {
                    const without = [...book.without].filter((other) => other !== id);
                    const value = checked ? without : [...without, id];
                    return changeBook(entries, book.id, { fact: "without", value }, now);
                  })
                }
              />
            );
          })}
        </Section>
      )}
      <Section title={<T>Put away</T>}>
        <Row
          name={gt`Agents stop using them, nothing is deleted`}
          control={
            <ButtonControl disabled={isStopping} onClick={() => void letGo()}>
              <T>Stop</T>
            </ButtonControl>
          }
        />
      </Section>
      <Problem>{problem}</Problem>
    </SubScreen>
  );
}
