import { T, useGT } from "gt-react";
import { useState } from "react";

import { useSettingsWindowLocation } from "../location";
import { ButtonControl, SelectControl } from "../ui/controls";
import { Row } from "../ui/Row";
import { useBeadsMachines, useBeadsServers } from "./beadsData";
import type { PlaceWay } from "./placeDraft";

export function useServerPlace(): PlaceWay {
  const gt = useGT();
  const { go } = useSettingsWindowLocation();
  const machines = useBeadsMachines();
  const servers = [...useBeadsServers()].map(([id, server]) => ({
    id,
    server,
    keeper: machines.find((machine) => machine.id === server.keeper),
  }));
  const [chosen, setChosen] = useState<string | null>(null);
  const one =
    servers.find(({ id }) => id === chosen) ??
    servers.find(({ keeper }) => keeper?.state === "on") ??
    servers[0];

  if (one === undefined) {
    return {
      rows: (
        <Row
          name={gt`Server`}
          control={
            <ButtonControl
              onClick={() => go({ page: "beads-servers", screens: [{ name: "add" }] })}
            >
              <T>Add one</T>
            </ButtonControl>
          }
        />
      ),
      draft: { missing: gt`There is no server yet.` },
    };
  }
  const { id, server, keeper } = one;
  return {
    rows: (
      <Row
        name={gt`Server`}
        control={
          <SelectControl
            value={id}
            options={servers.map((each) => ({ value: each.id, label: each.server.name }))}
            onChange={setChosen}
            className="w-52.5"
          />
        }
      />
    ),
    draft:
      keeper?.state === "on"
        ? { place: { kind: "server", serverId: id }, at: keeper.id }
        : {
            missing:
              keeper === undefined
                ? gt`The machine with the main key of ${{ server: server.name }} is not one of yours any more.`
                : keeper.state === "off"
                  ? gt`${{ machine: keeper.label }} is off. Only it can make a new database on ${{ server: server.name }}.`
                  : gt`${{ machine: keeper.label }} needs an update of mt3.`,
          },
  };
}
