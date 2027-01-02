import { T } from "gt-react";

import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function BeadsAgents() {
  return (
    <Page id="beads-agents">
      <Section id="beads-agents-all">
        <p className="mt-2 text-sm text-muted-foreground">
          <T>Agents are not told about notes yet.</T>
        </p>
      </Section>
    </Page>
  );
}
