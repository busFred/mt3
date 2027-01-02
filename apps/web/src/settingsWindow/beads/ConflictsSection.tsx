import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsConflict } from "@t3tools/contracts/beads";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { Fragment, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";
import { dateTimeFormatOf, formatTimeOrDay } from "~/timestampFormat";

import { ButtonControl } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { type BeadsMachine, bookOnMachines, useBeadsMachines } from "./beadsData";
import type { BookPartProps } from "./bookParts";
import { Problem } from "./parts";

/** What two machines changed at the same time, to choose one. Nothing without any. */
export function ConflictsSection({ book }: BookPartProps) {
  const machines = bookOnMachines(book, useBeadsMachines());
  return machines.flatMap(({ machine, here }) => {
    if (machine.state !== "on" || here === null || here.conflicts === 0) return [];
    const others = machines.filter((one) => one.machine.id !== machine.id);
    return [
      <MachineConflicts
        key={machine.id}
        book={book}
        machine={machine}
        otherName={others.length === 1 ? others[0]!.machine.label : null}
      />,
    ];
  });
}

/** The machine that fetched the other's change is the one that has to put them together. */
function MachineConflicts({
  book,
  machine,
  otherName,
}: BookPartProps & {
  readonly machine: Pick<BeadsMachine, "id" | "label">;
  /** Null when there are several. */
  readonly otherName: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const settle = useAtomCommand(beadsEnvironment.settle, { reportFailure: false });
  const found = beadsEnvironment.conflicts({
    environmentId: machine.id,
    input: { bookId: book.id },
  });
  const loaded = useAtomValue(found);
  const refresh = useAtomRefresh(found);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const conflicts = AsyncResult.getOrElse(loaded, () => []);

  const use = async ({ kind, id, mark }: BeadsConflict, side: "here" | "there") => {
    setProblem(null);
    setBusy(true);
    const result = await settle({
      environmentId: machine.id,
      input: { bookId: book.id, kind, id, use: side, mark },
    });
    setBusy(false);
    if (result._tag !== "Success") setProblem(atomCommandFailureMessage(result, m));
    // One that changed again meanwhile was refused, and its new text is there now.
    refresh();
  };

  return (
    <Section title={<T>Changed on two machines, choose one</T>}>
      {conflicts.map((conflict) => (
        <Fragment key={`${conflict.kind} ${conflict.id}`}>
          <Row
            name={
              conflict.kind === "fact"
                ? gt`Saved fact: ${{ name: conflict.title }}`
                : `${conflict.id}: ${conflict.title}`
            }
            help={gt`Nothing of this book is sent until you chose. The text that you do not choose stays to be read, as a comment or a finished note.`}
          />
          <SideRow
            where={machine.label}
            side={conflict.here}
            isBusy={isBusy}
            onUse={() => void use(conflict, "here")}
          />
          <SideRow
            where={otherName ?? gt`Another machine`}
            side={conflict.there}
            isBusy={isBusy}
            onUse={() => void use(conflict, "there")}
          />
        </Fragment>
      ))}
      <Problem>{problem}</Problem>
    </Section>
  );
}

function SideRow({
  where,
  side,
  isBusy,
  onUse,
}: {
  readonly where: string;
  readonly side: BeadsConflict["here"];
  readonly isBusy: boolean;
  readonly onUse: () => void;
}) {
  const format = useClientSettings(dateTimeFormatOf);
  const [nowMs] = useState(Date.now);
  const name = [
    side.by === "" ? where : `${where}, ${side.by}`,
    ...(side.at === null ? [] : [formatTimeOrDay(side.at, format, nowMs)]),
  ].join(", ");
  return (
    <Row
      name={name}
      indent
      status={
        <span className="block max-h-40 overflow-y-auto whitespace-pre-line [overflow-wrap:anywhere]">
          {side.text ?? <T>Deleted</T>}
        </span>
      }
      control={
        <ButtonControl disabled={isBusy} onClick={onUse}>
          <T>Use this</T>
        </ButtonControl>
      }
    />
  );
}
