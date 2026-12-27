import { useAtomValue } from "@effect/atom-react";
import { part, plural, T, useGT, useMessages } from "gt-react";

import { useEnvironments } from "~/state/environments";
import { resolveServerConfigVersionMismatch } from "~/versionSkew";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import { FoldedRows, ListRow } from "../ui/ListRow";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";
import { type ClientRow, type ComputerRow, unknownLinkNames } from "./machineList";
import { MachineItems } from "./MachineItems";
import { nameList } from "./machineNames";
import { type MachineRemoval, removalWaitsFor } from "./machineRemoval";
import { machineListAtom } from "./machinesState";
import { markAsked, mineStore, removalStore } from "./machinesStore";
import { type NamedMachine, notAskedAtom, notMineAtom } from "./otherMachines";
import { removedMachinesAtom, removingAtom, sharedRemovalsAtom, takenBackAtom } from "./removing";
import type { SharedRemoval } from "./sharedRemovals";

/** The one list: computers, phones, and every other sign-in, plus removals still open. */
export function MachineListSection() {
  const gt = useGT();
  const m = useMessages();
  const { openScreen } = useSettingsWindowLocation();
  const { rows, links } = useAtomValue(machineListAtom);
  const removals = useAtomValue(removalStore.atom);
  const shared = useAtomValue(sharedRemovalsAtom);
  const mine = useAtomValue(mineStore.atom);
  const { presentationById } = useEnvironments();
  const removing = useAtomValue(removingAtom);
  const removed = useAtomValue(removedMachinesAtom);
  const takenBack = useAtomValue(takenBackAtom);
  // A link that names no computer of the list still gives access, so it gets a row.
  const status = (online: boolean) => ({
    on: online,
    label: online ? gt`Online` : gt`Offline`,
  });
  const clients = rows.flatMap((row) => (row.type === "client" ? [row] : []));
  const isThisClient = (row: ClientRow) => row.device.thisClient;
  const computers = rows.flatMap((row) =>
    row.type === "computer" && !removing.has(row.environmentId) ? [row] : [],
  );
  const otherClients = clients.filter((row) => !isThisClient(row));
  const clientRow = (row: ClientRow) => (
    <ListRow
      key={row.device.id}
      name={row.device.name}
      dot={status(row.online || row.device.thisClient)}
      detail={
        row.device.thisClient
          ? row.device.phone
            ? gt`This phone`
            : gt`This browser`
          : row.limited
            ? gt`Limited`
            : row.device.via !== null
              ? gt`Came in through ${{ machine: row.device.via }}`
              : undefined
      }
      onOpen={() => openScreen("client", row.device.id)}
    />
  );
  const removedComputers = computers.filter((row) => removed.has(row.environmentId));
  const computerRow = (row: ComputerRow) => {
    const config = presentationById.get(row.environmentId)?.serverConfig;
    return (
      <ListRow
        key={row.environmentId}
        name={row.name}
        dot={status(row.online)}
        detail={
          row.thisComputer
            ? gt`This machine`
            : removed.has(row.environmentId)
              ? gt`Removed`
              : mine !== null && row.saved && !mine.includes(row.environmentId)
                ? gt`Not marked as yours`
                : !row.saved
                  ? gt`Not connected here`
                  : resolveServerConfigVersionMismatch(config, m) !== null
                    ? gt`Update ready`
                    : undefined
        }
        onOpen={() => openScreen("machine", row.environmentId)}
      >
        <MachineItems row={row} indent />
      </ListRow>
    );
  };
  return (
    <>
      <div className="h-3" />
      {computers.filter((row) => !removed.has(row.environmentId)).map(computerRow)}
      {clients.filter(isThisClient).map(clientRow)}
      {unknownLinkNames(links).map((name) => (
        <ListRow
          key={`link:${name}`}
          name={name}
          dot={{ on: false, label: gt`Not in your list` }}
          detail={gt`Unknown sign-in`}
          onOpen={() => openScreen("remove-link", name)}
        />
      ))}
      {removals.map((removal) => (
        <OpenRemovalRow
          key={removal.id}
          name={removal.name}
          waiting={removalWaitsFor(removal).map(({ label }) => label)}
          isTakenBack={takenBack.has(removal.id)}
          onOpen={() => openScreen("removal", removal.id)}
        />
      ))}
      {shared.map((removal) => (
        <OpenRemovalRow
          key={removal.id}
          name={removal.name}
          waiting={removal.waiting.map(({ label }) => label)}
          onOpen={() => openScreen("removal", removal.id)}
        />
      ))}
      <ConfirmMineRow />
      <FoldedRows label={<T>Removed</T>} count={removedComputers.length}>
        {removedComputers.map(computerRow)}
      </FoldedRows>
      <FoldedRows label={<T>Phones and other sign-ins</T>} count={otherClients.length}>
        {otherClients.map(clientRow)}
      </FoldedRows>
    </>
  );
}

function OpenRemovalRow({
  name,
  waiting,
  isTakenBack = false,
  onOpen,
}: {
  readonly name: string;
  readonly waiting: ReadonlyArray<string>;
  readonly isTakenBack?: boolean;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <ListRow
      name={name}
      dot={{ on: false, label: gt`Being removed` }}
      detail={
        isTakenBack
          ? gt`Added again on another device. Is that right?`
          : gt`Still has access to ${{ machines: nameList(waiting, m) }}`
      }
      onOpen={onOpen}
    />
  );
}

export function useNewMachinesText(machines: ReadonlyArray<NamedMachine>) {
  const gt = useGT();
  const m = useMessages();
  return {
    title: gt`New: ${{
      machines: nameList(
        machines.map(({ label }) => label),
        m,
      ),
    }}`,
    help: gt`Say whether it is yours. Until then it gets none of your settings.`,
  };
}

/** Offered while the user was not asked about a computer yet: all of them at first, new ones later. */
function ConfirmMineRow() {
  const gt = useGT();
  const { openScreen } = useSettingsWindowLocation();
  const mine = useAtomValue(mineStore.atom);
  const open = useAtomValue(notAskedAtom);
  const isNew = useNewMachinesText(open);
  const others = useAtomValue(notMineAtom);
  if (open.length === 0) {
    return others.length === 0 ? null : (
      <Row
        name={gt`${plural(
          { count: others.length },
          {
            one: part`${{ count: others.length }} machine is not marked as yours`,
            other: part`${{ count: others.length }} machines are not marked as yours`,
          },
        )}`}
        status={<T>They get none of your settings. Tick the ones that are yours.</T>}
        control={
          <ButtonControl onClick={() => openScreen("confirm")}>
            <T>Look through</T>
          </ButtonControl>
        }
      />
    );
  }
  return (
    <Row
      name={mine === null ? gt`These are my machines` : isNew.title}
      status={
        mine === null
          ? gt`Links them with each other, both ways, with no end date. Until you say so, your settings are not shared with them.`
          : isNew.help
      }
      control={
        <>
          <ButtonControl onClick={() => markAsked(open.map(({ environmentId }) => environmentId))}>
            <T>Not now</T>
          </ButtonControl>
          <ButtonControl onClick={() => openScreen("confirm")}>
            <T>Look through</T>
          </ButtonControl>
        </>
      }
    />
  );
}

/** A removal that waits for machines that are off, and what that means until then. */
export function OpenRemovalScreenBody({
  removal,
}: {
  readonly removal: MachineRemoval | SharedRemoval;
}) {
  const gt = useGT();
  const waiting = "waiting" in removal ? removal.waiting : removalWaitsFor(removal);
  return (
    <Section title={<T>Still has access to</T>}>
      {waiting.map((machine) => (
        <ListRow
          key={machine.environmentId}
          name={machine.label}
          detail={
            "state" in machine && machine.state === "recheck"
              ? gt`Signed out there, checked once more`
              : gt`Signed out when it is reached`
          }
          info={
            "state" in machine && machine.state === "recheck" ? (
              <T>It could have come back, so it is checked once more.</T>
            ) : "waiting" in removal ? (
              <T>Signed out when the device that started this reaches it.</T>
            ) : (
              <T>Signed out as soon as this app reaches it.</T>
            )
          }
        />
      ))}
    </Section>
  );
}
