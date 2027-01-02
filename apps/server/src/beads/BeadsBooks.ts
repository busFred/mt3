/** Which books there are, and where each one's notes are on this machine. */
import {
  type BeadsBook,
  type BeadsBookId,
  BeadsError,
  type BeadsOwner,
} from "@t3tools/contracts/beads";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { parseBeadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import type { ServerSettings as Settings } from "@t3tools/contracts/settings";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  bookOfProject,
  bookOfSession,
  type BookProject,
  type BookRecord,
  readBeadsBooks,
  readBeadsServers,
} from "@t3tools/shared/beadsBooks";
import { everywhereProjectKey } from "@t3tools/shared/everywhereSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import { connectedPath, isOfPlace, readConnected } from "./connectedServers.ts";
import { isWaiting } from "./listSwap.ts";
import { listOf, type NoteList, readList } from "./noteLists.ts";

export interface ProjectHere extends BookProject {
  readonly projectId: ProjectId;
  readonly title: string;
  readonly folder: string;
}

export interface BookHere {
  /** Where its notes are, or would be. Null when nothing of its owner is on this machine. */
  readonly folder: string | null;
  /** Null while there are none. */
  readonly list: NoteList | null;
}

/** Side chats and subagents; deeper than any real one, so a loop ends. */
const MAX_PARENTS = 32;

/**
 * Folders `here` cannot work out again: a list that was taken over can be anywhere, and two clones of
 * a repository on one machine are one project.
 */
const Folders = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const decodeFolders = Schema.decodeEffect(Folders);
const encodeFolders = Schema.encodeEffect(Folders);

export class BeadsBooks extends Context.Service<
  BeadsBooks,
  {
    readonly machineId: Effect.Effect<EnvironmentId>;
    readonly all: Effect.Effect<ReadonlyArray<BookRecord>, BeadsError>;
    readonly get: (bookId: BeadsBookId) => Effect.Effect<BookRecord, BeadsError>;
    readonly here: (book: BookRecord) => Effect.Effect<BookHere, BeadsError>;
    /** Whether a list is the one of the book's place, and not of a server that it has left. */
    readonly isOfPlace: (
      book: Pick<BeadsBook, "owner" | "place" | "database">,
      list: NoteList,
    ) => Effect.Effect<boolean, BeadsError>;
    /** Where a new book of this owner goes; null when this machine has no folder of the project. */
    readonly newFolder: (
      owner: BeadsOwner,
      database: string,
    ) => Effect.Effect<string | null, BeadsError>;
    /** Null forgets it. */
    readonly keepFolder: (
      bookId: BeadsBookId,
      folder: string | null,
    ) => Effect.Effect<void, BeadsError>;
    /** Without those of sessions without a project. */
    readonly projects: Effect.Effect<ReadonlyArray<ProjectHere>, BeadsError>;
    /** Holds a folder for each book of a group or workspace. */
    readonly notesFolder: string;
    /** The book a session writes to, or null. */
    readonly ofThread: (threadId: ThreadId) => Effect.Effect<BookRecord | null, BeadsError>;
    /** The book of a session's project, also when the session writes to that of its group or workspace. */
    readonly ofProject: (threadId: ThreadId) => Effect.Effect<BookRecord | null, BeadsError>;
    /** One at a time for each book, or folder, so nothing moves one while another sends it. */
    readonly alone: (
      what: string,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Says that a book's state changed here in a way no entry tells. */
    readonly changed: Effect.Effect<void>;
    readonly changes: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
  }
>()("t3/beads/BeadsBooks") {}

const unread = (message: string) => () => new BeadsError({ failure: "failed", message });
const settingsUnread = unread("The settings of this machine could not be read.");
const projectsUnread = unread("The projects of this machine could not be read.");

const beadsEntriesOf = ({ everywhere }: Settings) =>
  Object.entries(everywhere).flatMap(([key, { setAt }]) =>
    // A book of a workspace is gone once the workspace is.
    parseBeadsEntryKey(key) === null && !/^workspace\..*\.deleted$/.test(key)
      ? []
      : [`${key} ${setAt}`],
  );

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const identities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const foldersPath = path.join(config.stateDir, "beads-folders.json");
  const notesFolder = path.join(config.baseDir, "notes");
  const writing = yield* Semaphore.make(1);
  const locks = new Map<string, Semaphore.Semaphore>();
  const told = yield* PubSub.sliding<void>(1);

  const machineId = environment.getEnvironmentId;
  const everywhere = settings.getSettings.pipe(
    Effect.map((current) => current.everywhere),
    Effect.mapError(settingsUnread),
  );
  const all = Effect.map(everywhere, readBeadsBooks);

  /** Only a file that is not there is an empty one: a change would overwrite what could not be read. */
  const foldersSaved = Effect.gen(function* () {
    if (!(yield* fs.exists(foldersPath))) return {} satisfies typeof Folders.Type;
    return yield* Effect.flatMap(fs.readFileString(foldersPath), decodeFolders);
  });
  const readFolders = foldersSaved.pipe(Effect.orElseSucceed((): typeof Folders.Type => ({})));

  const keyOf = (project: Pick<ProjectStore.ProjectRow, "projectId" | "workspaceRoot">) =>
    identities.resolve(project.workspaceRoot).pipe(
      Effect.mapError(projectsUnread),
      Effect.map((repositoryIdentity) => everywhereProjectKey({ ...project, repositoryIdentity })),
    );

  /** Sessions without a project are in one whose folder is the scratch folder. */
  const scratch = path.resolve(scratchFolderRoot(config.baseDir, path));
  const isProject = ({ workspaceRoot }: Pick<ProjectStore.ProjectRow, "workspaceRoot">) =>
    path.resolve(workspaceRoot) !== scratch;

  const projects = Effect.gen(function* () {
    const machine = yield* machineId;
    const rows = yield* projectStore.list().pipe(Effect.mapError(projectsUnread));
    const found = yield* Effect.forEach(
      rows,
      (row) =>
        Effect.gen(function* () {
          if (!isProject(row)) return [];
          const project: ProjectHere = {
            machineId: machine,
            projectId: row.projectId,
            key: yield* keyOf(row),
            title: row.title,
            folder: row.workspaceRoot,
          };
          return [project];
        }),
      { concurrency: 4 },
    );
    return found.flat();
  }).pipe(Effect.withSpan("BeadsBooks.projects"));

  /** The project's folders here, with the one that already has notes first. */
  const foldersOf = Effect.fnUntraced(function* (isIts: (project: ProjectHere) => boolean) {
    const folders = (yield* projects).filter(isIts).map(({ folder }) => folder);
    const lists = yield* Effect.forEach(folders, (folder) =>
      listOf(folder).pipe(Effect.provideContext(files)),
    );
    const list = lists.find((found) => found !== null) ?? null;
    return { folder: list?.folder ?? folders[0] ?? null, list } satisfies BookHere;
  });

  const here: BeadsBooks["Service"]["here"] = Effect.fn("BeadsBooks.here")(function* (book) {
    const kept = (yield* readFolders)[book.id];
    if (kept !== undefined) {
      const list = yield* readList(kept).pipe(Effect.provideContext(files));
      // A project's folder may have moved; anything else is looked for only where it was.
      const isIt =
        list !== null ||
        book.owner.kind !== "project" ||
        (yield* isWaiting(kept).pipe(Effect.provideContext(files)));
      if (isIt) return { folder: kept, list };
    }
    if (book.owner.kind !== "project") {
      const folder = path.join(notesFolder, book.database);
      return { folder, list: null };
    }
    const found = yield* foldersOf((project) => bookOfProject([book], project) !== null);
    return found.folder === null && kept !== undefined ? { folder: kept, list: null } : found;
  });

  const newFolder: BeadsBooks["Service"]["newFolder"] = Effect.fn("BeadsBooks.newFolder")(
    function* (owner, database) {
      if (owner.kind !== "project") return path.join(notesFolder, database);
      const machine = yield* machineId;
      const isCopy = ({ projectId }: ProjectHere) =>
        owner.copies.some((copy) => copy.machine === machine && copy.projectId === projectId);
      return (yield* foldersOf((project) => project.key === owner.key || isCopy(project))).folder;
    },
  );

  const keepFolder: BeadsBooks["Service"]["keepFolder"] = Effect.fn("BeadsBooks.keepFolder")(
    function* (bookId, folder) {
      const { [bookId]: _before, ...others } = yield* foldersSaved;
      const contents = yield* encodeFolders(
        folder === null ? others : { ...others, [bookId]: folder },
      );
      yield* writeFileStringAtomically({ filePath: foldersPath, contents }).pipe(
        Effect.provideContext(files),
      );
    },
    Effect.mapError(unread("The folder of these notes could not be saved.")),
    writing.withPermits(1),
  );

  const shellOf = (threadId: ThreadId) =>
    projections
      .getThreadShell(threadId)
      .pipe(Effect.mapError(unread("The session could not be read.")));
  const projectOf = Effect.fnUntraced(function* (projectId: ProjectId) {
    const row = Option.getOrNull(
      yield* projectStore.get(projectId).pipe(Effect.mapError(projectsUnread)),
    );
    return row !== null && isProject(row)
      ? { projectId: row.projectId, key: yield* keyOf(row) }
      : null;
  });
  const ofThread: BeadsBooks["Service"]["ofThread"] = Effect.fn("BeadsBooks.ofThread")(
    function* (threadId) {
      const shells = [];
      let next: ThreadId | null = threadId;
      while (next !== null && shells.length < MAX_PARENTS) {
        const shell: Effect.Success<ReturnType<typeof shellOf>> = yield* shellOf(next);
        if (shell === null) break;
        shells.push(shell);
        next = shell.lineage.parentThreadId;
      }
      const [session] = shells;
      if (session === undefined) return null;
      return bookOfSession(yield* everywhere, {
        machineId: yield* machineId,
        threadIds: shells.map(({ id }) => id),
        groupId: shells.find(({ group }) => group)?.group?.id ?? null,
        project: yield* projectOf(session.projectId),
      });
    },
  );
  const ofProject: BeadsBooks["Service"]["ofProject"] = Effect.fn("BeadsBooks.ofProject")(
    function* (threadId) {
      const session = yield* shellOf(threadId);
      const project = session === null ? null : yield* projectOf(session.projectId);
      if (project === null) return null;
      return bookOfProject(yield* all, { ...project, machineId: yield* machineId });
    },
  );

  return BeadsBooks.of({
    machineId,
    all,
    get: Effect.fn("BeadsBooks.get")(function* (bookId) {
      const book = (yield* all).find(({ id }) => id === bookId);
      if (book !== undefined) return book;
      return yield* new BeadsError({
        failure: "not_found",
        message: "This machine does not know these notes yet. Try again in a moment.",
      });
    }),
    here,
    isOfPlace: Effect.fn("BeadsBooks.isOfPlace")(
      function* (book, list) {
        const connected = yield* readConnected(connectedPath(path, config.stateDir));
        return yield* isOfPlace(book, list, connected, readBeadsServers(yield* everywhere));
      },
      Effect.provideContext(files),
      Effect.mapError(unread("What is connected here could not be read.")),
    ),
    newFolder,
    keepFolder,
    projects,
    notesFolder,
    ofThread,
    ofProject,
    alone: (what) => {
      const lock = locks.get(what) ?? Semaphore.makeUnsafe(1);
      locks.set(what, lock);
      return lock.withPermits(1);
    },
    changed: PubSub.publish(told, undefined).pipe(Effect.asVoid),
    changes: Effect.gen(function* () {
      const ofSettings = yield* settings.subscribeChanges;
      const ofBooks = yield* PubSub.subscribe(told);
      const before = yield* settings.getSettings.pipe(
        Effect.map((current) => beadsEntriesOf(current).join("\n")),
        Effect.orElseSucceed(() => ""),
      );
      return Stream.merge(
        Stream.fromSubscription(ofBooks),
        ofSettings.pipe(
          Stream.map((current) => beadsEntriesOf(current).join("\n")),
          (entries) => Stream.concat(Stream.make(before), entries),
          Stream.changes,
          Stream.drop(1),
          Stream.map(() => undefined),
        ),
      );
    }),
  });
});

export const layer = Layer.effect(BeadsBooks, make);
