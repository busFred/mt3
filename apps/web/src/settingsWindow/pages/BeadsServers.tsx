import type { BeadsServer } from "@t3tools/contracts/beads";
import { T, part, plural, useGT } from "gt-react";

import { Button } from "~/components/ui/button";
import { formatBytes } from "~/lib/formatBytes";

import { AddServerScreen } from "../beads/AddServerScreen";
import { type BeadsMachine, useBeadsMachines, useBeadsServers } from "../beads/beadsData";
import { Named } from "../beads/parts";
import { type ServerSays, useServerSays } from "../beads/serverData";
import { ServerScreen } from "../beads/ServerScreen";
import { useSettingsWindowLocation } from "../location";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function BeadsServers() {
  const gt = useGT();
  const { page, screen, openScreen, back, go } = useSettingsWindowLocation();
  const machines = useBeadsMachines();
  const servers = useBeadsServers();
  const open = screen?.item === undefined ? undefined : servers.get(screen.item);

  if (screen?.name === "add") {
    return (
      <AddServerScreen
        key={screen.item}
        known={open}
        onDone={(id) => go({ page, screens: [{ name: "server", item: id }] })}
      />
    );
  }
  if (screen?.name === "server" && screen.item !== undefined && open !== undefined) {
    return <ServerScreen key={screen.item} serverId={screen.item} server={open} onRemoved={back} />;
  }

  return (
    <Page
      id="beads-servers"
      action={
        <Button
          size="sm"
          variant="outline"
          aria-label={gt`Add a server`}
          onClick={() => openScreen("add")}
        >
          <T>Add</T>
        </Button>
      }
    >
      <Section id="beads-servers-all">
        {[...servers].map(([id, server]) => (
          <ServerRow
            key={id}
            serverId={id}
            server={server}
            machines={machines}
            onOpen={() => openScreen("server", id)}
          />
        ))}
        {servers.size === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <T>No servers yet.</T>
          </p>
        ) : null}
      </Section>
    </Page>
  );
}

function ServerRow({
  serverId,
  server,
  machines,
  onOpen,
}: {
  readonly serverId: string;
  readonly server: BeadsServer;
  readonly machines: ReadonlyArray<BeadsMachine>;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { says, keeper } = useServerSays(serverId, server, machines);
  const machine = keeper?.label ?? "";
  const running = (state: Extract<ServerSays, { kind: "running" }>["state"]) => {
    const count = state.databases.length;
    const databases = gt`${plural(
      { count },
      { one: part`${{ count }} database`, other: part`${{ count }} databases` },
    )}`;
    return state.bytes === null
      ? databases
      : gt`${{ databases }}, ${{ size: formatBytes(state.bytes) }}, on ${{ machine }}`;
  };
  const detail = {
    running: () => (says.kind === "running" ? running(says.state) : ""),
    asking: () => (server.isRunHere ? gt`on ${{ machine }}` : ""),
    byHand: () => gt`you connected it by hand`,
    trouble: () => gt`does not answer`,
    keeperOff: () => gt`${{ machine }} is off`,
    keeperTooOld: () => gt`${{ machine }} needs an update of mt3`,
    keeperGone: () => gt`its machine is not yours any more`,
  }[says.kind]();
  return (
    <ListRow
      name={
        <Named
          name={server.name}
          dot={says.kind === "running" ? "ok" : "off"}
          tag={server.isRunHere ? undefined : gt`Connected only`}
        />
      }
      detail={detail}
      onOpen={onOpen}
    />
  );
}
