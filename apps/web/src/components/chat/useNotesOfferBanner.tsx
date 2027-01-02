import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { BeadsOverview } from "@t3tools/contracts/beads";
import type { ServerSettings } from "@t3tools/contracts/settings";
import {
  areNotesDeclined,
  bookOfSession,
  readBeadsBooks,
  type BookSession,
} from "@t3tools/shared/beadsBooks";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT } from "gt-react";
import { NotebookPenIcon } from "lucide-react";
import { useEffect } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNotesProjects } from "~/settingsWindow/beads/beadsData";
import { setDeclined } from "~/settingsWindow/beads/declinedNotes";
import { everywhereEntriesAtom } from "~/settingsWindow/everywhere/copyAtoms";
import { settingsWindowLink } from "~/settingsWindow/link";
import { beadsEnvironment } from "~/state/beads";
import { serverEnvironment } from "~/state/server";
import { projectKeyOf } from "~/workspaces/sameProject";

import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** By project, the one session that asks. Every other one stays quiet, whether it was answered or not. */
const ASKED_KEY = "t3code:notes-offers:v1";
const Asked = Schema.Record(Schema.String, Schema.String);
const NONE_ASKED: typeof Asked.Type = {};

const NO_OVERVIEW = Atom.make(AsyncResult.initial<BeadsOverview>());

interface NotesOffer {
  readonly projectKey: string;
  readonly askedIn: string;
}

/** "Shall agents keep notes for this project?", in one session of a project without any. */
export function useNotesOfferBanner(
  thread: Pick<
    EnvironmentThreadShell,
    "environmentId" | "id" | "lineage" | "group" | "archivedAt"
  > | null,
  project: EnvironmentProject | null,
  newProjects: ServerSettings["beadsNewProjects"],
): ComposerBannerStackItem | null {
  const gt = useGT();
  const [asked] = useLocalStorage(ASKED_KEY, NONE_ASKED, Asked);
  const environmentId = thread?.environmentId ?? null;
  const session: BookSession | null =
    thread === null ||
    project === null ||
    project.isScratch === true ||
    newProjects !== "ask" ||
    thread.archivedAt !== null ||
    thread.lineage.parentThreadId !== null
      ? null
      : {
          machineId: thread.environmentId,
          threadIds: [thread.id],
          groupId: thread.group?.id ?? null,
          project: { projectId: project.id, key: projectKeyOf(project) },
        };
  const offer: NotesOffer | null =
    session === null
      ? null
      : {
          projectKey: session.project!.key,
          askedIn: `${session.machineId}/${session.threadIds[0]}`,
        };
  const isItsSession =
    offer !== null && (asked[offer.projectKey] ?? offer.askedIn) === offer.askedIn;
  const hasAnswer = useAtomValue(
    everywhereEntriesAtom,
    (entries) =>
      !isItsSession ||
      session === null ||
      bookOfSession(entries, session) !== null ||
      areNotesDeclined(entries, {
        kind: "project",
        key: session.project!.key,
        name: "-",
        copies: [],
      }),
  );
  const keepsNotes = useAtomValue(
    everywhereEntriesAtom,
    (entries) => !hasAnswer && readBeadsBooks(entries).length > 0,
  );
  const canSetUp = useAtomValue(beadsEnvironment.takeOver.permissionAtom(environmentId));
  const knowsNotes = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.beads === true,
  );
  const overview = useAtomValue(
    hasAnswer || !canSetUp || !knowsNotes || environmentId === null
      ? NO_OVERVIEW
      : beadsEnvironment.overview({ environmentId, input: {} }),
    (result) => AsyncResult.getOrElse(result, () => null),
  );
  if (
    offer === null ||
    project === null ||
    overview === null ||
    // Only whoever has the program or notes somewhere is asked, as agents are told of it only then.
    (overview.bd === null && !keepsNotes) ||
    // Its own list is taken over in Settings, where it is found.
    overview.found.some(({ projectId }) => projectId === project.id)
  ) {
    return null;
  }
  return {
    id: `notes-offer:${offer.projectKey}`,
    variant: "default",
    icon: <NotebookPenIcon />,
    title: gt`Shall agents keep notes for ${{ name: project.title }}?`,
    actions: <NotesOfferActions offer={offer} project={project} />,
  };
}

function NotesOfferActions({
  offer: { projectKey, askedIn },
  project,
}: {
  readonly offer: NotesOffer;
  readonly project: EnvironmentProject;
}) {
  const navigate = useNavigate();
  const [, setAsked] = useLocalStorage(ASKED_KEY, NONE_ASKED, Asked);
  const notesProject = useNotesProjects().find(({ copies }) =>
    copies.some(
      ({ machine, projectId }) => machine === project.environmentId && projectId === project.id,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once it is on screen, this browser remembers which session asks, and no other window does
  useEffect(() => {
    setAsked((before) =>
      before[projectKey] === undefined ? { ...before, [projectKey]: askedIn } : before,
    );
  }, [askedIn, projectKey, setAsked]);
  if (notesProject === undefined) return null;
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        onClick={() =>
          void navigate(
            settingsWindowLink({
              page: "beads-projects",
              screens: [{ name: "project", item: notesProject.id }],
            }),
          )
        }
      >
        <T>Set up</T>
      </Button>
      <Button size="xs" variant="outline" onClick={() => setDeclined(notesProject, true)}>
        <T>No notes</T>
      </Button>
    </>
  );
}
