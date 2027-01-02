import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import {
  BeadsDatabaseName,
  type BeadsOwner,
  type BeadsPlace,
  type BeadsStep,
} from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { beadsBookId, changeBook, noteBook, notesName } from "@t3tools/shared/beadsBooks";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { TextControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { TickRow } from "../ui/TickRow";
import type { BeadsMachine } from "./beadsData";
import { STEP_TEXTS } from "./beadsTexts";
import { Problem, WayChoice } from "./parts";
import { useGitPlace } from "./useGitPlace";
import { useMachinePlace } from "./useMachinePlace";
import { useServerPlace } from "./useServerPlace";

const isName = Schema.is(BeadsDatabaseName);

/** The same form for a project, a workspace and a group; only the rows of the place differ. */
export function SetUpScreen({
  name,
  parentTitle,
  machines,
  hasFolder,
  ownerAt,
  onDone,
}: {
  readonly name: string;
  readonly parentTitle?: string;
  readonly machines: ReadonlyArray<BeadsMachine>;
  /** Whether a machine has a folder of the owner. */
  readonly hasFolder: (machine: EnvironmentId) => boolean;
  readonly ownerAt: (machine: EnvironmentId) => BeadsOwner;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const setUp = useAtomCommand(beadsEnvironment.setUp, { reportFailure: false });
  const [kind, setKind] = useState<BeadsPlace["kind"]>("machine");
  const suggested = notesName(name) ?? "notes";
  const [database, setDatabase] = useState(suggested);
  const [prefix, setPrefix] = useState(suggested.split("-")[0] ?? suggested);
  const [without, setWithout] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const [step, setStep] = useState<BeadsStep | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const withFolder = machines.filter(({ id }) => hasFolder(id));
  const on = withFolder.filter(({ state }) => state === "on");
  const ways = {
    machine: useMachinePlace({ machines: on, database }),
    // One that takes no part cannot make the notes.
    git: useGitPlace({ machines: on.filter(({ id }) => !without.has(id)), database }),
    server: useServerPlace(),
  };
  const { rows, draft } = ways[kind];
  const wrongName = [database, prefix].some((text) => !isName(text))
    ? gt`A name has small letters, digits and single dashes, begins with a letter and has at most 30.`
    : null;
  const hasNone = kind === "git" && on.length > 0 && on.every(({ id }) => without.has(id));
  const missing =
    wrongName ??
    (hasNone
      ? gt`Tick at least one machine that is on.`
      : "missing" in draft
        ? draft.missing
        : null);

  const start = async () => {
    if ("missing" in draft) return;
    setProblem(null);
    setStep("checking");
    const result = await setUp({
      environmentId: draft.at,
      input: {
        request: { owner: ownerAt(draft.at), database, prefix, place: draft.place },
        onStep: setStep,
      },
    });
    setStep(null);
    if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    const { book } = result.value;
    const bookId = beadsBookId(book.owner);
    const isNoted = changeEverywhereEntries((entries, now) => {
      let next = noteBook(entries, book, now);
      if (draft.send) next = changeBook(next, bookId, { fact: "send", value: draft.send }, now);
      return kind === "machine" || without.size === 0
        ? next
        : changeBook(next, bookId, { fact: "without", value: [...without] }, now);
    });
    if (isNoted) onDone();
  };

  return (
    <SubScreen
      title={gt`Set up notes for ${{ name }}`}
      parentTitle={parentTitle}
      footer={
        <Button
          size="sm"
          variant="outline"
          disabled={missing !== null || step !== null}
          onClick={() => void start()}
        >
          <T>Set up</T>
        </Button>
      }
    >
      <Section title={<T>Where to keep them</T>}>
        <WayChoice
          label={gt`Where to keep them`}
          value={kind}
          onChange={setKind}
          ways={[
            { value: "machine", name: gt`Only on one machine`, detail: gt`needs no network` },
            {
              value: "git",
              name: gt`In a Git repository`,
              detail: gt`works offline, other machines follow`,
            },
            { value: "server", name: gt`On a server`, detail: gt`all machines see it at once` },
          ]}
        />
        {rows}
      </Section>
      <Section title={<T>Names</T>}>
        <Row
          name={gt`Database`}
          control={<TextControl value={database} onCommit={setDatabase} className="w-52.5" />}
        />
        <Row
          name={gt`Notes are called`}
          help={gt`What the name of each note begins with.`}
          control={
            <>
              <TextControl value={prefix} onCommit={setPrefix} className="w-24" />
              <span className="w-26.5 truncate text-sm text-muted-foreground">{`${prefix}-a3f2`}</span>
            </>
          }
        />
      </Section>
      <Section title={<T>Key</T>}>
        {kind === "machine" ? (
          <Row name={gt`None needed`} />
        ) : kind === "git" ? (
          <Row name={gt`Git sign-in of each machine`} />
        ) : (
          <Row
            name={gt`A new one, only for these notes`}
            control={<ValueText>{gt`mt3 makes it and gives it to the machines below`}</ValueText>}
          />
        )}
      </Section>
      {kind === "machine" ? null : (
        <Section title={<T>Machines</T>}>
          {withFolder.map(({ id, label, state }) => (
            <TickRow
              key={id}
              name={label}
              checked={!without.has(id)}
              detail={
                state === "off"
                  ? gt`off, follows when it is back`
                  : state === "tooOld"
                    ? gt`needs an update of mt3`
                    : undefined
              }
              onChange={(checked) => {
                const next = new Set(without);
                if (checked) next.delete(id);
                else next.add(id);
                setWithout(next);
              }}
            />
          ))}
        </Section>
      )}
      <Problem>{step === null ? (problem ?? missing) : `${m(STEP_TEXTS[step])}…`}</Problem>
    </SubScreen>
  );
}
