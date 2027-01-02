import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type { BeadsServer, BeadsStep } from "@t3tools/contracts/beads";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { type BeadsMachine, bookOnMachines, useBeadsMachines, useBeadsServers } from "./beadsData";
import { STEP_TEXTS } from "./beadsTexts";
import type { BookPartProps } from "./bookParts";
import { connectMachine, useConnectProblems } from "./connectMissing";
import { useServerSays } from "./serverData";

/** The key of a book on a server, and why a machine is not connected to a book others have too. */
export function KeySection({ book }: BookPartProps) {
  const servers = useBeadsServers();
  const machines = bookOnMachines(book, useBeadsMachines());
  const { place } = book;
  const server = place.kind === "server" ? servers.get(place.serverId) : undefined;
  const missing = machines.filter(({ here }) => here?.state === "missing");
  return (
    <>
      {place.kind === "server" && server !== undefined ? (
        <Section title={<T>Key</T>}>
          <ServerKey book={book} serverId={place.serverId} server={server} />
        </Section>
      ) : null}
      {place.kind === "machine" || missing.length === 0 ? null : (
        <Section title={<T>Not connected yet</T>}>
          {missing.map(({ machine }) => (
            <MissingMachine key={machine.id} book={book} machine={machine} />
          ))}
        </Section>
      )}
    </>
  );
}

function ServerKey({
  book,
  serverId,
  server,
}: BookPartProps & { readonly serverId: string; readonly server: BeadsServer }) {
  const gt = useGT();
  const m = useMessages();
  const { go } = useSettingsWindowLocation();
  const replaceKey = useAtomCommand(beadsEnvironment.replaceKey, { reportFailure: false });
  const machines = useBeadsMachines();
  const { says, keeper } = useServerSays(serverId, server, machines, !server.isRunHere);
  const [isBusy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  if (says.kind === "byHand") {
    return (
      <Row
        name={gt`The one you connected with`}
        status={gt`mt3 found it and uses it as it is. Without the server's main key it cannot make a new one or show sizes.`}
        control={
          <ButtonControl
            onClick={() =>
              go({ page: "beads-servers", screens: [{ name: "add", item: serverId }] })
            }
          >
            <T>Enter main key</T>
          </ButtonControl>
        }
      />
    );
  }

  const make = async () => {
    if (keeper === null) return;
    setResult(null);
    setBusy(true);
    const made = await replaceKey({ environmentId: keeper.id, input: { bookId: book.id } });
    setBusy(false);
    if (made._tag !== "Success") return setResult(atomCommandFailureMessage(made, m));
    const without = made.value.machines.flatMap(({ machine, hasKey }) =>
      hasKey ? [] : (machines.find(({ id }) => id === machine)?.label ?? []),
    );
    setResult(
      without.length === 0
        ? gt`Every machine has the new key.`
        : gt`There is a new key. Without it until they can be reached: ${{ machines: without.join(", ") }}.`,
    );
  };

  const holders = bookOnMachines(book, machines).filter(({ here }) => here?.state === "ready");
  const why =
    says.kind === "keeperGone"
      ? gt`The machine with the server's main key is not one of yours any more, so there can be no new one.`
      : says.kind === "keeperOff"
        ? gt`${{ machine: keeper?.label ?? "" }} is off. Only it can make a new one.`
        : says.kind === "keeperTooOld"
          ? gt`${{ machine: keeper?.label ?? "" }} needs an update of mt3 before it can make a new one.`
          : null;
  return (
    <Row
      name={gt`Opens only these notes`}
      help={gt`Make a new one when somebody else may have seen it. The old one stops working at once, and every machine with these notes gets the new one.`}
      status={
        result ??
        why ??
        (holders.length === 0
          ? undefined
          : gt`On ${{ machines: holders.map(({ machine }) => machine.label).join(", ") }}`)
      }
      control={
        <ButtonControl disabled={isBusy || why !== null} onClick={() => void make()}>
          <T>Make a new one</T>
        </ButtonControl>
      }
    />
  );
}

function MissingMachine({ book, machine }: BookPartProps & { readonly machine: BeadsMachine }) {
  const m = useMessages();
  const problem = useConnectProblems(book.id)(machine.id);
  const [step, setStep] = useState<BeadsStep | null>(null);
  const connect = async () => {
    setStep("checking");
    await connectMachine(machine.id, book, setStep);
    setStep(null);
  };
  return (
    <Row
      name={machine.label}
      status={step === null ? problem : m(STEP_TEXTS[step])}
      control={
        <ButtonControl disabled={step !== null} onClick={() => void connect()}>
          <T>Connect</T>
        </ButtonControl>
      }
    />
  );
}
