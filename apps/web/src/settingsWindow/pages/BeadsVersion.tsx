import { useGT } from "gt-react";

import { useBeadsMachines } from "../beads/beadsData";
import { EverywhereRow } from "../everywhere/EverywhereRow";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function BeadsVersion() {
  const gt = useGT();
  const machines = useBeadsMachines();
  return (
    <Page id="beads-version">
      <Section id="beads-version-all">
        {machines.map(({ id, label, state, overview }) => (
          <ListRow
            key={id}
            name={label}
            detail={
              state === "off"
                ? gt`off`
                : state === "tooOld"
                  ? gt`needs an update of mt3`
                  : overview === null
                    ? undefined
                    : (overview.bd?.version ?? gt`bd is not installed`)
            }
          />
        ))}
      </Section>
      <Section id="beads-version-later">
        <EverywhereRow id="beads-look-for-updates" />
      </Section>
    </Page>
  );
}
