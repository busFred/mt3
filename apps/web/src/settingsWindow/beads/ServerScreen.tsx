import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import type {
  BeadsChangeServerInput,
  BeadsServer,
  BeadsServerState,
} from "@t3tools/contracts/beads";
import { noteServer } from "@t3tools/shared/beadsBooks";
import { T, part, plural, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatBytes } from "~/lib/formatBytes";
import { beadsEnvironment } from "~/state/beads";
import { useAtomCommand } from "~/state/use-atom-command";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import type { SettingsWindowTarget } from "../link";
import { useSettingsWindowLocation } from "../location";
import { ButtonControl, SelectControl, TextControl, ValueText } from "../ui/controls";
import { ListRow } from "../ui/ListRow";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";
import { bookOnMachines, useBeadsBooks, useBeadsMachines, useNotesProjects } from "./beadsData";
import { notesOfPlace } from "./notesOwners";
import { Named, Problem } from "./parts";
import { useServerSays } from "./serverData";
import { LOWEST_OWN_PORT, readPort, useCopyOptions, useReachOptions } from "./serverOptions";

/** One server: where it is, what is on it, and letting go of it. */
export function ServerScreen({
  serverId,
  server,
  onRemoved,
}: {
  readonly serverId: string;
  readonly server: BeadsServer;
  readonly onRemoved: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { page, go } = useSettingsWindowLocation();
  const change = useAtomCommand(beadsEnvironment.changeServer, { reportFailure: false });
  const remove = useAtomCommand(beadsEnvironment.removeServer, { reportFailure: false });
  const reachOptions = useReachOptions();
  const copyOptions = useCopyOptions();
  const { says, keeper, refresh } = useServerSays(serverId, server, useBeadsMachines());
  const used = useBeadsBooks().filter(
    ({ place }) => place.kind === "server" && place.serverId === serverId,
  );
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const { isRunHere } = server;
  const stops = isRunHere && keeper !== null;
  const state = "state" in says ? says.state : null;
  const machine = keeper?.label ?? "";
  const canChange = !isBusy && keeper?.state === "on" && says.kind !== "byHand";

  const save = async (input: Omit<BeadsChangeServerInput, "serverId">) => {
    setProblem(null);
    setBusy(true);
    const result = await change({ environmentId: server.keeper, input: { serverId, ...input } });
    setBusy(false);
    refresh();
    if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    const after = result.value.server;
    changeEverywhereEntries((entries, now) => noteServer(entries, serverId, after, now));
  };
  const savePort = (text: string) => {
    const port = readPort(text, isRunHere ? LOWEST_OWN_PORT : 1);
    if (port !== null) return void save({ port });
    setProblem(
      isRunHere
        ? gt`A port is a number from 1024 to 65535.`
        : gt`A port is a number from 1 to 65535.`,
    );
  };
  const letGo = async () => {
    setProblem(null);
    if (used[0] !== undefined) {
      return setProblem(
        gt`The notes of ${{ name: used[0].owner.name }} are on this server. Move them or stop them first.`,
      );
    }
    if (keeper !== null) {
      setBusy(true);
      const result = await remove({ environmentId: keeper.id, input: { serverId } });
      setBusy(false);
      if (result._tag !== "Success") return setProblem(atomCommandFailureMessage(result, m));
    }
    if (changeEverywhereEntries((entries, now) => noteServer(entries, serverId, undefined, now))) {
      onRemoved();
    }
  };

  const status = {
    running: gt`Running`,
    asking: gt`Asking ${{ machine }}`,
    byHand: gt`You connected it by hand`,
    trouble: gt`Does not answer`,
    keeperOff: gt`${{ machine }} is off`,
    keeperTooOld: gt`${{ machine }} needs an update of mt3`,
    keeperGone: gt`The machine with its main key is not yours any more`,
  }[says.kind];
  const detail =
    state === null
      ? undefined
      : [
          ...(state.bytes === null ? [] : [formatBytes(state.bytes)]),
          ...(state.version === null ? [] : [`Dolt ${state.version}`]),
        ].join(", ");
  return (
    <SubScreen title={server.name}>
      <ListRow
        name={<Named name={status} dot={says.kind === "running" ? "ok" : "off"} />}
        detail={detail}
      />
      <Problem>
        {problem ?? (says.kind === "trouble" || says.kind === "byHand" ? says.problem : null)}
      </Problem>
      <Section title={<T>Address</T>}>
        <Row
          name={gt`Address`}
          help={
            isRunHere ? gt`The name of ${{ machine }} where the server can be reached.` : undefined
          }
          control={
            <ValueText>
              <span dir="ltr">{server.host}</span>
            </ValueText>
          }
        />
        <Row
          name={gt`Port`}
          help={gt`All machines with notes there follow by themselves.`}
          control={
            <TextControl
              value={String(server.port)}
              onCommit={savePort}
              inputMode="numeric"
              disabled={!canChange}
              className="w-52.5"
            />
          }
        />
        {isRunHere && state !== null ? (
          <Row
            name={gt`Who can reach it`}
            help={gt`Never the internet. With "Only its own machine", agents on other machines cannot read or write these notes.`}
            control={
              <SelectControl
                value={state.reach}
                options={reachOptions}
                onChange={(reach) => void save({ reach })}
                disabled={!canChange}
                className="w-52.5"
              />
            }
          />
        ) : null}
        <Row
          name={gt`Main key`}
          status={
            says.kind === "byHand"
              ? undefined
              : gt`Makes and removes the projects' keys. Agents never get it.`
          }
          control={
            says.kind === "byHand" ? (
              <ButtonControl
                onClick={() => go({ page, screens: [{ name: "add", item: serverId }] })}
              >
                <T>Enter</T>
              </ButtonControl>
            ) : (
              <ValueText>
                {keeper === null ? gt`on another machine` : gt`on ${{ machine }}`}
              </ValueText>
            )
          }
        />
      </Section>
      {state === null || state.databases.length === 0 ? null : (
        <Section title={<T>Databases</T>}>
          {state.databases.map((database) => (
            <DatabaseRow key={database.name} database={database} />
          ))}
        </Section>
      )}
      {isRunHere && state !== null ? (
        <Section title={<T>Copies</T>}>
          <Row
            name={gt`Copy of all notes`}
            help={gt`Each is as large as all notes here, and the newest 2 stay. They are on the same disk, so they do not help when it fails.`}
            status={
              state.copies.folder === null
                ? undefined
                : gt`${{ size: formatBytes(state.copies.bytes) }} in ${{ folder: state.copies.folder }}`
            }
            control={
              <SelectControl
                value={state.copies.every}
                options={copyOptions}
                onChange={(copies) => void save({ copies })}
                disabled={!canChange}
                className="w-52.5"
              />
            }
          />
        </Section>
      ) : null}
      <Section title={<T>Put away</T>}>
        <Row
          name={
            stops
              ? gt`The server stops, all notes stay on its disk`
              : gt`mt3 forgets the server, which goes on as it is`
          }
          help={
            isRunHere ? gt`Run one on the same machine again, and the notes are back.` : undefined
          }
          control={
            <ButtonControl
              disabled={isBusy || (keeper !== null && keeper.state !== "on")}
              onClick={() => void letGo()}
            >
              {stops ? <T>Stop</T> : <T>Forget</T>}
            </ButtonControl>
          }
        />
      </Section>
    </SubScreen>
  );
}

function DatabaseRow({
  database: { name, bookId, entries: count, bytes },
}: {
  readonly database: BeadsServerState["databases"][number];
}) {
  const gt = useGT();
  const { go } = useSettingsWindowLocation();
  const machines = useBeadsMachines();
  const book = useBeadsBooks().find(({ id }) => id === bookId);
  const project = useNotesProjects().find((one) => one.book !== null && one.book.id === bookId);
  const place: SettingsWindowTarget | null =
    project !== undefined
      ? { page: "beads-projects", screens: [{ name: "project", item: project.id }] }
      : book !== undefined && book.owner.kind !== "project"
        ? notesOfPlace(book.owner)
        : null;
  const takePart = book === undefined ? 0 : bookOnMachines(book, machines).length;
  const details = [
    gt`${plural({ count }, { one: part`${{ count }} entry`, other: part`${{ count }} entries` })}`,
    ...(bytes === null ? [] : [formatBytes(bytes)]),
    ...(takePart === 0
      ? []
      : [
          gt`${plural(
            { count: takePart },
            {
              one: part`${{ count: takePart }} machine`,
              other: part`${{ count: takePart }} machines`,
            },
          )}`,
        ]),
  ];
  return (
    <ListRow
      name={
        <Named
          name={name}
          tag={
            book === undefined
              ? gt`No project`
              : book.owner.kind === "workspace"
                ? gt`Workspace`
                : book.owner.kind === "group"
                  ? gt`Group`
                  : undefined
          }
        />
      }
      detail={details.join(", ")}
      {...(place === null ? {} : { onOpen: () => go(place) })}
    />
  );
}
