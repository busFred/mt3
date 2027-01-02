import { beadsBookId } from "@t3tools/shared/beadsBooks";
import { part, plural, T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";

import { useBeadsBooks, useBeadsMachines } from "../beads/beadsData";
import { bookSummary, notesText } from "../beads/beadsTexts";
import { BookScreen } from "../beads/BookScreen";
import { GoneScreen } from "../beads/GoneScreen";
import { MoveScreen } from "../beads/MoveScreen";
import { useIsGone, useNotesOwners } from "../beads/notesOwners";
import { OldNotesSection } from "../beads/OldNotesSection";
import { Named } from "../beads/parts";
import { SetUpScreen } from "../beads/SetUpScreen";
import { EverywhereRow } from "../everywhere/EverywhereRow";
import { useSettingsWindowLocation } from "../location";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Section } from "../ui/Section";
import { SubScreen } from "../ui/SubScreen";

export default function BeadsGroups() {
  const gt = useGT();
  const { screen, openScreen, back } = useSettingsWindowLocation();
  const machines = useBeadsMachines();
  const books = useBeadsBooks().filter(({ owner }) => owner.kind !== "project");
  const owners = useNotesOwners();
  const isGone = useIsGone();
  const kindTag = (kind: string) => (kind === "group" ? gt`Group` : gt`Workspace`);
  const ownerOf = (id: string) => owners.find(({ owner }) => beadsBookId(owner) === id);

  if (screen?.name === "move") {
    const book = books.find(({ id }) => id === screen.item);
    if (book !== undefined) {
      const name = ownerOf(book.id)?.owner.name ?? book.owner.name;
      return <MoveScreen book={book} name={name} onDone={back} />;
    }
  }
  if (screen?.name === "group" || screen?.name === "workspace") {
    const kind = screen.name;
    const known = owners.find(({ owner }) => owner.kind === kind && owner.id === screen.item);
    const book = books.find(
      ({ owner }) => owner.kind === kind && "id" in owner && owner.id === screen.item,
    );
    if (book !== undefined) {
      return isGone(book) ? (
        <GoneScreen book={book} onDeleted={back} />
      ) : (
        <>
          <BookScreen
            book={book}
            name={known?.owner.name ?? book.owner.name}
            // Notes of a group have a folder of their own on any machine.
            hasFolder={() => true}
            onStopped={back}
          />
          <OldNotesSection book={book} />
        </>
      );
    }
    if (known !== undefined) {
      return (
        <SetUpScreen
          key={known.owner.id}
          name={known.owner.name}
          machines={machines}
          hasFolder={() => true}
          ownerAt={() => known.owner}
          // The same screen shows the notes now.
          onDone={() => undefined}
        />
      );
    }
  }
  if (screen?.name === "add") {
    const free = owners.filter(({ owner }) => !books.some(({ id }) => id === beadsBookId(owner)));
    return (
      <SubScreen title={gt`Notes of its own for`}>
        {free.map(({ owner, sessions }) => (
          <ListRow
            key={owner.id}
            name={<Named name={owner.name} dot="none" tag={kindTag(owner.kind)} />}
            detail={
              sessions === null
                ? undefined
                : gt`${plural(
                    { count: sessions },
                    {
                      one: part`${{ count: sessions }} session`,
                      other: part`${{ count: sessions }} sessions`,
                    },
                  )}`
            }
            onOpen={() => openScreen(owner.kind, owner.id)}
          />
        ))}
        {free.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <T>No group or workspace is without notes of its own.</T>
          </p>
        ) : null}
      </SubScreen>
    );
  }

  const rows = (wantsGone: boolean) =>
    books
      .filter((book) => isGone(book) === wantsGone)
      .map((book) => {
        const { dot, detail } = bookSummary(gt, book, machines);
        const counts = machines
          .flatMap(({ overview }) => overview?.books ?? [])
          .find(({ bookId, counts }) => bookId === book.id && counts !== null)?.counts;
        const waits = book.gone === null || book.gone === "ask";
        const notes = counts ? notesText(gt, counts) : null;
        return (
          <ListRow
            key={book.id}
            name={
              <Named
                name={ownerOf(book.id)?.owner.name ?? book.owner.name}
                dot={!wantsGone ? dot : waits ? "ask" : "off"}
                tag={kindTag(book.owner.kind)}
              />
            }
            detail={
              !wantsGone || notes === null
                ? detail
                : waits
                  ? gt`${{ notes }}, waiting for your answer`
                  : gt`${{ notes }}, only to read`
            }
            onOpen={() => {
              if ("id" in book.owner) openScreen(book.owner.kind, book.owner.id);
            }}
          />
        );
      });
  return (
    <Page
      id="beads-groups"
      action={
        <Button size="sm" variant="outline" onClick={() => openScreen("add")}>
          <T>Add</T>
        </Button>
      }
    >
      <Section id="beads-groups-own">{rows(false)}</Section>
      <Section id="beads-groups-gone">{rows(true)}</Section>
      <Section id="beads-groups-later">
        <EverywhereRow id="beads-gone-notes" />
      </Section>
    </Page>
  );
}
