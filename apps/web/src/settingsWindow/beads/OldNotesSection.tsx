import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatBytes } from "~/lib/formatBytes";
import { ensureLocalApi } from "~/localApi";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { ButtonControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { useBeadsMachines } from "./beadsData";
import type { BookPartProps } from "./bookParts";
import { Problem } from "./parts";

/** What moves left behind, on each machine, until the user deletes it. */
export function OldNotesSection({ book }: BookPartProps) {
  const gt = useGT();
  const m = useMessages();
  const deleteOld = useAtomCommand(beadsEnvironment.deleteOld, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const old = useBeadsMachines().flatMap(({ id, label, overview }) =>
    (overview?.old ?? [])
      .filter(({ bookId }) => bookId === book.id)
      .map((notes) => ({ ...notes, machine: id, label })),
  );
  if (old.length === 0) return null;

  const remove = async (machine: EnvironmentId, label: string, folder: string) => {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      [
        gt`Delete the old notes on ${{ machine: label }}?`,
        gt`The notes that agents use now stay. This cannot be taken back.`,
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setProblem(null);
    const result = await deleteOld({
      environmentId: machine,
      input: { bookId: book.id, folder },
    });
    if (result._tag !== "Success") setProblem(`${label}: ${atomCommandFailureMessage(result, m)}`);
  };

  return (
    <Section title={<T>Old notes, only to read</T>}>
      {old.map(({ machine, label, folder, bytes }) => (
        <Row
          key={`${machine}|${folder}`}
          name={gt`On ${{ machine: label }}`}
          help={gt`In ${{ folder }}`}
          control={
            <>
              <ValueText>{formatBytes(bytes)}</ValueText>
              <ButtonControl onClick={() => void remove(machine, label, folder)}>
                <T>Delete</T>
              </ButtonControl>
            </>
          }
        />
      ))}
      <Problem>{problem}</Problem>
    </Section>
  );
}
