import { T, useGT } from "gt-react";

import { ownerOf, useBeadsMachines, useNotesProjects } from "../beads/beadsData";
import { bookSummary, notesText, placeTag } from "../beads/beadsTexts";
import { BookScreen } from "../beads/BookScreen";
import { FolderScreen } from "../beads/FolderScreen";
import { FoundScreen, foundName, listIn } from "../beads/FoundScreen";
import { MoveScreen } from "../beads/MoveScreen";
import { OldNotesSection } from "../beads/OldNotesSection";
import { Named } from "../beads/parts";
import { SetUpScreen } from "../beads/SetUpScreen";
import { EverywhereRow } from "../everywhere/EverywhereRow";
import { useSettingsWindowLocation } from "../location";
import { ButtonControl } from "../ui/controls";
import { ListRow } from "../ui/ListRow";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

export default function BeadsProjects() {
  const gt = useGT();
  const { screen, screens, openScreen, back, go } = useSettingsWindowLocation();
  const machines = useBeadsMachines();
  const projects = useNotesProjects();
  const found = machines.flatMap((machine) =>
    (machine.overview?.found ?? []).map((list) => ({
      machine,
      list,
      item: `${machine.id}|${list.folder}`,
    })),
  );

  if (screen?.name === "project") {
    const project = projects.find(({ id }) => id === screen.item);
    if (project !== undefined) {
      const hasFolder = (id: string) => project.copies.some(({ machine }) => machine === id);
      return project.book === null ? (
        <SetUpScreen
          key={project.id}
          name={project.name}
          machines={machines}
          hasFolder={hasFolder}
          ownerAt={(machine) => ownerOf(project, machine)}
          // The same screen shows the book now.
          onDone={() => undefined}
        />
      ) : (
        <>
          <BookScreen
            book={project.book}
            name={project.name}
            hasFolder={hasFolder}
            onStopped={back}
          />
          <OldNotesSection book={project.book} />
        </>
      );
    }
  }
  if (screen?.name === "move") {
    const project = projects.find(({ book }) => book?.id === screen.item);
    if (project?.book) return <MoveScreen book={project.book} name={project.name} onDone={back} />;
  }
  if (screen?.name === "folder") {
    return (
      <FolderScreen
        machines={machines}
        onChosen={(machine, folder) => openScreen("found", `${machine}|${folder}`)}
      />
    );
  }
  if (screen?.name === "found" && screen.item !== undefined) {
    const { item } = screen;
    const split = item.indexOf("|");
    const machine = machines.find(({ id }) => id === item.slice(0, split));
    if (machine !== undefined) {
      return (
        <FoundScreen
          key={item}
          list={found.find((one) => one.item === item)?.list ?? listIn(item.slice(split + 1))}
          machine={machine}
          projects={projects}
          parentTitle={screens.length > 1 ? gt`Notes in another folder` : undefined}
          onDone={go}
        />
      );
    }
  }

  // A project whose own folder has notes stands below, where they can be taken over.
  const isFound = (copy: { readonly machine: string; readonly projectId: string }) =>
    found.some(
      ({ machine, list }) => machine.id === copy.machine && list.projectId === copy.projectId,
    );
  const listed = projects.filter(({ book, copies }) => book !== null || !copies.some(isFound));
  return (
    <Page id="beads-projects">
      <Section id="beads-projects-all">
        {listed.map((project) => {
          const { id, name, book } = project;
          const summary = book === null ? null : bookSummary(gt, book, machines);
          return (
            <ListRow
              key={id}
              name={
                <Named
                  name={name}
                  dot={summary?.dot ?? "none"}
                  tag={book === null ? undefined : placeTag(gt, book)}
                />
              }
              detail={summary?.detail ?? gt`no notes`}
              onOpen={() => openScreen("project", id)}
            />
          );
        })}
        {listed.length === 0 && found.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            <T>No projects yet.</T>
          </p>
        ) : null}
      </Section>
      <Section id="beads-new-projects-section">
        <EverywhereRow id="beads-new-projects" />
      </Section>
      <Section id="beads-found">
        {found.map(({ machine, list, item }) => (
          <ListRow
            key={item}
            name={foundName(list, machine, projects)}
            detail={
              list.counts === null
                ? gt`on ${{ machine: machine.label }}`
                : gt`${{ notes: notesText(gt, list.counts) }} on ${{ machine: machine.label }}`
            }
            onOpen={() => openScreen("found", item)}
          />
        ))}
        <Row
          name={gt`In another folder`}
          help={gt`Notes that no project here leads to, such as those of a folder of their own.`}
          control={
            <ButtonControl onClick={() => openScreen("folder")}>
              <T>Choose folder</T>
            </ButtonControl>
          }
        />
      </Section>
    </Page>
  );
}
