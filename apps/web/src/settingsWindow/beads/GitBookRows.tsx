import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsStep } from "@t3tools/contracts/beads";
import { changeBook } from "@t3tools/shared/beadsBooks";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { ButtonControl, SelectControl } from "../ui/controls";
import { Row } from "../ui/Row";
import { bookOnMachines, useBeadsMachines } from "./beadsData";
import { STEP_TEXTS } from "./beadsTexts";
import type { BookPartProps } from "./bookParts";
import { useSendOptions } from "./useSendOptions";

/** When a book in a repository is sent and fetched, and by which machine. Nothing for other books. */
export function GitBookRows({ book }: BookPartProps) {
  const gt = useGT();
  const m = useMessages();
  const sendOptions = useSendOptions();
  const machines = bookOnMachines(book, useBeadsMachines());
  const sync = useAtomCommand(beadsEnvironment.sync, { reportFailure: false });
  const [running, setRunning] = useState<{
    readonly machine: string;
    readonly step: BeadsStep;
  } | null>(null);
  const [problems, setProblems] = useState<ReadonlyArray<string>>([]);
  if (book.place.kind !== "git") return null;
  const connected = machines.filter(
    ({ machine, here }) =>
      machine.state === "on" && (here?.state === "ready" || here?.state === "trouble"),
  );

  const sendNow = async () => {
    const failed: Array<string> = [];
    setProblems([]);
    // One after the other, so each gets what the one before sent.
    for (const { machine } of connected) {
      const show = (step: BeadsStep) => setRunning({ machine: machine.label, step });
      show("checking");
      const result = await sync({
        environmentId: machine.id,
        input: { request: { bookId: book.id }, onStep: show },
      });
      if (result._tag !== "Success") {
        failed.push(`${machine.label}: ${atomCommandFailureMessage(result, m)}`);
      }
    }
    setRunning(null);
    setProblems(failed);
  };

  return (
    <>
      <Row
        name={gt`Send and fetch`}
        help={gt`mt3 asks before each time whether the repository is still private. If it is not, nothing is sent and you see it here.`}
        control={
          <SelectControl
            value={book.send}
            options={sendOptions}
            onChange={(value) =>
              void changeEverywhereEntries((entries, now) =>
                changeBook(entries, book.id, { fact: "send", value }, now),
              )
            }
            className="w-52.5"
          />
        }
      />
      <Row
        name={gt`Last sent and fetched`}
        status={
          running !== null ? (
            `${running.machine}: ${m(STEP_TEXTS[running.step])}`
          ) : problems.length > 0 ? (
            <span className="whitespace-pre-line">{problems.join("\n")}</span>
          ) : (
            machines.map(({ machine, here }) => (
              <span key={machine.id} className="block">
                {machine.label}:{" "}
                {here?.syncedAt ? <RelativeTime timestamp={here.syncedAt} /> : gt`not yet`}
              </span>
            ))
          )
        }
        control={
          <ButtonControl
            disabled={running !== null || connected.length === 0}
            onClick={() => void sendNow()}
          >
            <T>Send</T>
          </ButtonControl>
        }
      />
    </>
  );
}
