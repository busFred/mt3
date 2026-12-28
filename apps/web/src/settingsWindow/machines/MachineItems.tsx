import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";

import { useEnvironments } from "~/state/environments";

import { useSettingsWindowLocation } from "../location";
import { ListRow } from "../ui/ListRow";
import type { ComputerRow } from "./machineList";
import { useOnMachines } from "./machineNames";
import { machineListAtom } from "./machinesState";

/** Everything signed in from one computer. Nothing with access is hidden without a word. */
export function MachineItems({
  row,
  indent = false,
}: {
  readonly row: ComputerRow;
  readonly indent?: boolean;
}) {
  const gt = useGT();
  const onMachines = useOnMachines();
  const { openScreen } = useSettingsWindowLocation();
  const { environments } = useEnvironments();
  const links = useAtomValue(machineListAtom).links.filter(
    ({ under }) => under === row.environmentId,
  );
  const labelOf = (id: string) =>
    environments.find(({ environmentId }) => environmentId === id)?.label ?? id;
  const claimed = links.filter(({ claimedBy }) => claimedBy !== null);
  const reached = [...new Set(claimed.map(({ environmentId }) => labelOf(environmentId)))];
  const oldNames = [
    ...new Set(claimed.flatMap(({ saysFrom }) => (saysFrom === row.name ? [] : [saysFrom]))),
  ];
  const unclaimed = links.filter(({ claimedBy }) => claimedBy === null);
  if (row.clients.length + links.length === 0) {
    return <ListRow indent={indent} name={<T>Nothing is signed in from it.</T>} />;
  }
  return (
    <>
      {row.clients.map(({ device, by }) => {
        const machines = [
          ...new Set(device.places.map(({ environmentId }) => labelOf(environmentId))),
        ];
        return (
          <ListRow
            key={device.id}
            indent={indent}
            name={by === "said" ? device.name : gt`Its T3 Code app`}
            detail={onMachines(machines)}
            info={[
              by === "said"
                ? gt`You said it is on this computer.`
                : device.thisClient
                  ? gt`This app.`
                  : gt`Its own app.`,
              gt`Signed in on ${{ machines: machines.join(", ") }}.`,
            ]}
            {...(by === "said" ? { onOpen: () => openScreen("client", device.id) } : {})}
          />
        );
      })}
      {claimed.length === 0 ? null : (
        <ListRow
          indent={indent}
          name={gt`Its agents`}
          detail={gt`can work ${{ where: onMachines(reached) }}`}
          info={[
            gt`They can start work on ${{ machines: reached.join(", ") }}.`,
            oldNames.length === 0
              ? null
              : gt`Known there as ${{ names: oldNames.join(", ") }}, the name it had when it was linked.`,
          ]}
        />
      )}
      {[...new Set(unclaimed.map(({ saysFrom }) => saysFrom))].map((saysFrom) => {
        const machines = [
          ...new Set(
            unclaimed.flatMap((link) =>
              link.saysFrom === saysFrom ? [labelOf(link.environmentId)] : [],
            ),
          ),
        ];
        return (
          <ListRow
            key={saysFrom}
            indent={indent}
            name={gt`Agents that call themselves ${{ name: saysFrom }}`}
            detail={onMachines(machines)}
            info={[
              gt`Signed in on ${{ machines: machines.join(", ") }}.`,
              ...(row.online
                ? [
                    gt`This machine does not say they are its own.`,
                    gt`They are most likely left from before. Open it to sign them out.`,
                  ]
                : [gt`Most likely its own. It can't say so while it is off.`]),
            ]}
            onOpen={() => openScreen("remove-link", saysFrom)}
          />
        );
      })}
    </>
  );
}
