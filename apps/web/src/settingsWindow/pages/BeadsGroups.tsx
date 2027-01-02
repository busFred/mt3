import { useGT } from "gt-react";

import { useBeadsBooks, useBeadsMachines } from "../beads/beadsData";
import { bookSummary } from "../beads/beadsTexts";
import { Named } from "../beads/parts";
import { EverywhereRow } from "../everywhere/EverywhereRow";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";

export default function BeadsGroups() {
  const gt = useGT();
  const machines = useBeadsMachines();
  const books = useBeadsBooks().filter(({ owner }) => owner.kind !== "project");
  const rows = (isGone: boolean) =>
    books
      .filter(({ gone }) => (gone !== null) === isGone)
      .map((book) => {
        const { dot, detail } = bookSummary(gt, book, machines);
        return (
          <ListRow
            key={book.id}
            name={
              <Named
                name={book.owner.name}
                dot={isGone ? "off" : dot}
                tag={book.owner.kind === "group" ? gt`Group` : gt`Workspace`}
              />
            }
            detail={detail}
          />
        );
      });
  return (
    <Page id="beads-groups">
      <Section id="beads-groups-own">{rows(false)}</Section>
      <Section id="beads-groups-gone">{rows(true)}</Section>
      <Section id="beads-groups-later">
        <EverywhereRow id="beads-gone-notes" />
      </Section>
    </Page>
  );
}
