import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type {
  BeadsServer,
  BeadsServerCopies,
  BeadsServerReach,
  BeadsStep,
} from "@t3tools/contracts/beads";
import { noteServer } from "@t3tools/shared/beadsBooks";
import * as Redacted from "effect/Redacted";
import { T, useGT, useMessages } from "gt-react";
import { type ComponentProps, useState } from "react";

import { SecretInput } from "~/components/settings/SecretInput";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { SelectControl, ValueText } from "../ui/controls";
import { Row } from "../ui/Row";
import { useRowLabel } from "../ui/rowLabel";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { useBeadsMachines, useBeadsServers } from "./beadsData";
import { STEP_TEXTS } from "./beadsTexts";
import { Problem, WayChoice } from "./parts";
import { LOWEST_OWN_PORT, readPort, useCopyOptions, useReachOptions } from "./serverOptions";

/** Runs a server on one of the user's machines, or takes one that runs already. */
export function AddServerScreen({
  known,
  onDone,
}: {
  /** One that was connected by hand, whose main key the user enters now. */
  readonly known: BeadsServer | undefined;
  readonly onDone: (serverId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const runServer = useAtomCommand(beadsEnvironment.runServer, { reportFailure: false });
  const addServer = useAtomCommand(beadsEnvironment.addServer, { reportFailure: false });
  const reachOptions = useReachOptions();
  const copyOptions = useCopyOptions();
  const servers = [...useBeadsServers().values()];
  const on = useBeadsMachines().filter(({ state }) => state === "on");
  const [kind, setKind] = useState<"own" | "there">(known === undefined ? "own" : "there");
  const [chosen, setChosen] = useState<string | undefined>(known?.keeper);
  const [name, setName] = useState(known?.name ?? null);
  const [reach, setReach] = useState<BeadsServerReach>("network");
  const [copies, setCopies] = useState<BeadsServerCopies>("none");
  const [port, setPort] = useState(String(known?.port ?? 3307));
  const [host, setHost] = useState(known?.host ?? "");
  const [user, setUser] = useState("root");
  const [key, setKey] = useState("");
  const [step, setStep] = useState<BeadsStep | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const isOwn = kind === "own";
  const machines = isOwn
    ? on.filter(({ id }) => !servers.some((one) => one.isRunHere && one.keeper === id))
    : on;
  const machine = machines.find(({ id }) => id === chosen) ?? machines[0];
  const suggested = isOwn ? machine && gt`Server on ${{ machine: machine.label }}` : host.trim();
  const shownName = name ?? suggested ?? "";
  const shownPort = readPort(port, isOwn ? LOWEST_OWN_PORT : 1);
  const missing =
    machine === undefined
      ? isOwn && on.length > 0
        ? gt`Each machine that is on runs a server already.`
        : gt`No machine is on.`
      : shownPort === null
        ? isOwn
          ? gt`A port is a number from 1024 to 65535.`
          : gt`A port is a number from 1 to 65535.`
        : !isOwn && host.trim() === ""
          ? gt`The address is missing.`
          : !isOwn && (user.trim() === "" || key === "")
            ? gt`The sign-in name or the main key is missing.`
            : shownName.trim() === ""
              ? gt`The name is missing.`
              : null;

  const start = async () => {
    if (machine === undefined || shownPort === null || missing !== null) return;
    const names = { name: shownName.trim(), port: shownPort };
    setProblem(null);
    setStep(isOwn ? "checking" : "connecting");
    const result = isOwn
      ? await runServer({
          environmentId: machine.id,
          input: { request: { ...names, reach, copies }, onStep: setStep },
        })
      : await addServer({
          environmentId: machine.id,
          input: { ...names, host: host.trim(), user: user.trim(), adminKey: Redacted.make(key) },
        });
    setStep(null);
    if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    setKey("");
    const { id, server } = result.value;
    if (changeEverywhereEntries((entries, now) => noteServer(entries, id, server, now))) onDone(id);
  };

  const machineRow = (
    <Row
      name={isOwn ? gt`Machine` : gt`Keep the main key on`}
      help={
        isOwn
          ? gt`Agents everywhere can use the notes while this machine is on.`
          : gt`This machine makes the databases and keys there. The main key stays on it.`
      }
      control={
        <SelectControl
          value={machine?.id ?? null}
          options={machines.map(({ id, label }) => ({ value: id, label }))}
          onChange={setChosen}
          placeholder={gt`None`}
          disabled={machines.length === 0}
          className="w-52.5"
        />
      }
    />
  );
  // A server is known by its address: with another one the key would belong to a second server.
  const fixed = (text: string) => (
    <ValueText>
      <span dir="ltr">{text}</span>
    </ValueText>
  );
  const portRow = (
    <Row
      name={gt`Port`}
      control={known ? fixed(port) : <TextField value={port} onValue={setPort} />}
    />
  );

  return (
    <SubScreen
      title={known === undefined ? gt`Add a server` : gt`Main key of ${{ server: known.name }}`}
      footer={
        <Button
          size="sm"
          variant="outline"
          disabled={missing !== null || step !== null}
          onClick={() => void start()}
        >
          {isOwn ? <T>Set up</T> : <T>Connect</T>}
        </Button>
      }
    >
      <Section title={known === undefined ? <T>Which one</T> : <T>Sign-in</T>}>
        {known === undefined ? (
          <WayChoice
            label={gt`Which one`}
            value={kind}
            onChange={setKind}
            ways={[
              {
                value: "own",
                name: gt`Run one on a machine of mine`,
                detail: gt`mt3 installs Dolt there`,
              },
              {
                value: "there",
                name: gt`Use one that runs already`,
                detail: gt`you enter address and key`,
              },
            ]}
          />
        ) : null}
        {isOwn ? (
          <>
            {machineRow}
            <Row
              name={gt`Who can reach it`}
              help={gt`Never the internet. Each project gets a key of its own for its notes.`}
              control={
                <SelectControl
                  value={reach}
                  options={reachOptions}
                  onChange={setReach}
                  className="w-52.5"
                />
              }
            />
            {portRow}
            <Row
              name={gt`Copy of all notes`}
              status={
                copies === "none"
                  ? undefined
                  : gt`In mt3's own folder on that machine, each as large as all notes there. The newest 2 stay. They do not help when its disk fails.`
              }
              control={
                <SelectControl
                  value={copies}
                  options={copyOptions}
                  onChange={setCopies}
                  className="w-52.5"
                />
              }
            />
          </>
        ) : (
          <>
            <Row
              name={gt`Address`}
              control={known ? fixed(host) : <TextField value={host} onValue={setHost} />}
            />
            {portRow}
            <Row name={gt`Sign-in name`} control={<TextField value={user} onValue={setUser} />} />
            <Row
              name={gt`Main key`}
              help={gt`The password of that sign-in. It may make databases and keys.`}
              control={<KeyField value={key} onValue={setKey} />}
            />
            {machineRow}
          </>
        )}
        <Row
          name={gt`Call it`}
          control={<TextField value={shownName} onValue={setName} maxLength={200} />}
        />
      </Section>
      <Problem>{step === null ? (problem ?? missing) : `${m(STEP_TEXTS[step])}…`}</Problem>
    </SubScreen>
  );
}

type FieldProps = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "size"> & {
  readonly value: string;
  readonly onValue: (value: string) => void;
};

/** Counts while the user types, so the button below is ready with the last letter. */
function TextField({ onValue, ...props }: FieldProps) {
  return (
    <Input
      size="sm"
      className="w-52.5 max-w-full"
      spellCheck={false}
      {...useRowLabel(undefined)}
      {...props}
      onChange={(event) => onValue(event.currentTarget.value)}
    />
  );
}

const KeyField = ({ value, onValue }: Pick<FieldProps, "value" | "onValue">) => (
  <SecretInput
    size="sm"
    className="w-52.5 max-w-full"
    {...useRowLabel(undefined)}
    value={value}
    onChange={(event) => onValue(event.currentTarget.value)}
  />
);
