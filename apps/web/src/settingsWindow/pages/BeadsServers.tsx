import { T } from "gt-react";

import { useBeadsServers } from "../beads/beadsData";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function BeadsServers() {
  const servers = [...useBeadsServers()];
  return (
    <Page id="beads-servers">
      <Section id="beads-servers-all">
        {servers.map(([id, { name, host, port }]) => (
          <ListRow key={id} name={name} detail={<span dir="ltr">{`${host}:${port}`}</span>} />
        ))}
        {servers.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <T>No servers yet.</T>
          </p>
        ) : null}
      </Section>
    </Page>
  );
}
