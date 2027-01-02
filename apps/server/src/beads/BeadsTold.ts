/** What agents read about the notes of their session, and when they are told that it changed. */
import type { ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsCounts, BeadsError } from "@t3tools/contracts/beads";
import { parseBeadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import {
  type AgentNotes,
  agentNotesChange,
  agentNotesInstructions,
  agentNotesKey,
} from "@t3tools/provider-core/server/agentNotes";
import { lacksThreadEnvironment } from "@t3tools/provider-core/server/threadEnvironment";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { areNotesDeclined, type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import { everywhereProjectKey } from "@t3tools/shared/everywhereSettings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import { listOf } from "./noteLists.ts";

export class BeadsTold extends Context.Service<
  BeadsTold,
  {
    /** Null for a session without notes. Never with a key. */
    readonly text: (book: BookRecord | null) => Effect.Effect<string, BeadsError>;
    /** Null when the session is told nothing. */
    readonly ofThread: (threadId: ThreadId) => Effect.Effect<AgentNotes | null>;
    /** What its agent gets when it asks. */
    readonly state: (threadId: ThreadId) => Effect.Effect<NotesState>;
    /**
     * What to say with the next message, as the session was told of another book before; else "".
     * `delivered` once the agent has it, also when there is nothing to say.
     */
    readonly change: (session: {
      readonly threadId: ThreadId;
      readonly providerThreadId: ProviderThreadId;
      readonly driver: string;
      /** False for one that reads its instructions only now. */
      readonly hasStarted: boolean;
    }) => Effect.Effect<{ readonly note: string; readonly delivered: Effect.Effect<void> }>;
  }
>()("t3/beads/BeadsTold") {}

export interface NotesState {
  readonly state:
    | "ready"
    | "trouble"
    | "elsewhere"
    | "notSetUp"
    | "noProgram"
    | "none"
    | "declined";
  readonly counts: BeadsCounts | null;
  readonly problem: string | null;
  readonly instructions: string;
}

/** By session of a provider, the book it knows. One that is not in here was told of none. */
const Told = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const decodeTold = Schema.decodeEffect(Told);
const encodeTold = Schema.encodeEffect(Told);
const MAX_TOLD = 5_000;

/** One word for bash, PowerShell and cmd. `bd` takes `/` on Windows too, which no shell reads anew. */
export const shellWord = (word: string, platform: NodeJS.Platform): string => {
  const plain = platform === "win32" ? word.replaceAll("\\", "/") : word;
  return /^[\w@%+=:,./-]+$/.test(plain)
    ? plain
    : `"${platform === "win32" ? plain : plain.replaceAll(/[\\"$`]/g, "\\$&")}"`;
};

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const identities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const platform = yield* HostProcess.Platform;
  const toldPath = path.join(config.stateDir, "beads-told.json");
  const writing = yield* Semaphore.make(1);
  /** What a thread was told last, for the moment something cannot be read. */
  const last = new Map<ThreadId, AgentNotes | null>();

  const bookNotes = Effect.fn("BeadsTold.bookNotes")(function* (book: BookRecord) {
    const notes = {
      kind: "book",
      bookId: book.id,
      of: book.owner.kind,
      name: book.owner.name,
    } as const;
    if (!takesPart(book, yield* books.machineId)) {
      return { ...notes, reach: { missing: "elsewhere" } } satisfies AgentNotes;
    }
    const program = yield* bd.find;
    if (program === null) {
      return { ...notes, reach: { missing: "noProgram" } } satisfies AgentNotes;
    }
    const { list } = yield* books.here(book);
    // In a folder without a list bd takes the next one above it.
    if (list === null || list.isOnDisk !== (book.place.kind !== "server")) {
      return { ...notes, reach: { missing: "notSetUp" } } satisfies AgentNotes;
    }
    const found = yield* resolveCommandPath("bd", { env: yield* HostProcess.Environment }).pipe(
      Effect.provideContext(files),
    );
    const command = found === program.path ? "bd" : shellWord(program.path, platform);
    return {
      ...notes,
      reach: { call: `${command} -C ${shellWord(list.folder, platform)}` },
    } satisfies AgentNotes;
  });

  /** A session of a group or workspace also reads what its project has, if that is here. */
  const notesOf = Effect.fn("BeadsTold.notesOf")(function* (book: BookRecord, threadId: ThreadId) {
    const notes = yield* bookNotes(book);
    if (book.owner.kind === "project" || !("call" in notes.reach)) return notes;
    const project = yield* books.ofProject(threadId).pipe(
      Effect.flatMap((found) => (found === null ? Effect.succeed(null) : bookNotes(found))),
      // Its own notes are known, whatever is wrong with those.
      Effect.orElseSucceed(() => null),
    );
    return project !== null && "call" in project.reach
      ? ({ ...notes, projectCall: project.reach.call } satisfies AgentNotes)
      : notes;
  });

  /**
   * That the user wants none is always said. Only who keeps notes somewhere, or has the program, pays
   * for the line that a project has none.
   */
  const withoutBook = Effect.fn("BeadsTold.withoutBook")(function* (
    threadId: ThreadId,
    hasBooks: boolean,
  ) {
    const { beadsNewProjects, everywhere } = yield* settings.getSettings;
    const isOffered = beadsNewProjects === "ask" && (hasBooks || (yield* bd.find) !== null);
    // Spares everyone else the look at the project.
    const isAnyDeclined = Object.entries(everywhere).some(([entry, { value }]) => {
      const parsed = value === true ? parseBeadsEntryKey(entry) : null;
      return parsed !== null && "fact" in parsed && parsed.fact === "declined";
    });
    if (!isOffered && !isAnyDeclined) return null;
    const session = yield* projections.getThreadShell(threadId);
    const row = session === null ? null : Option.getOrNull(yield* projects.get(session.projectId));
    if (row === null) return null;
    const folder = path.resolve(row.workspaceRoot);
    if (folder === path.resolve(scratchFolderRoot(config.baseDir, path))) return null;
    const repositoryIdentity = yield* identities.resolve(row.workspaceRoot);
    const key = everywhereProjectKey({ ...row, repositoryIdentity });
    if (areNotesDeclined(everywhere, { kind: "project", key, name: row.title, copies: [] })) {
      return { kind: "declined" } satisfies AgentNotes;
    }
    if (!isOffered) return null;
    // Its own list that mt3 does not know: what the project says about it holds.
    if ((yield* listOf(folder).pipe(Effect.provideContext(files))) !== null) return null;
    return { kind: "none" } satisfies AgentNotes;
  });

  const ofThread = Effect.fn("BeadsTold.ofThread")(
    function* (threadId: ThreadId) {
      const hasBooks = (yield* books.all).length > 0;
      const book = hasBooks ? yield* books.ofThread(threadId) : null;
      const notes: AgentNotes | null =
        book === null ? yield* withoutBook(threadId, hasBooks) : yield* notesOf(book, threadId);
      if (notes === null) last.delete(threadId);
      else last.set(threadId, notes);
      return notes;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The notes of a session could not be read.", { threadId, cause }).pipe(
            Effect.as(last.get(threadId) ?? null),
          ),
        ),
      ),
  );

  const readTold = fs.readFileString(toldPath).pipe(
    Effect.flatMap(decodeTold),
    Effect.orElseSucceed((): typeof Told.Type => ({})),
  );

  const keepTold = Effect.fn("BeadsTold.keepTold")(
    function* (providerThreadId: ProviderThreadId, book: string | null) {
      const { [providerThreadId]: before, ...others } = yield* readTold;
      if ((before ?? null) === book) return;
      const entries = Object.entries(others).slice(1 - MAX_TOLD);
      const contents = yield* encodeTold(
        Object.fromEntries(book === null ? entries : [...entries, [providerThreadId, book]]),
      );
      yield* writeFileStringAtomically({ filePath: toldPath, contents }).pipe(
        Effect.provideContext(files),
      );
    },
    writing.withPermits(1),
    // Told twice is better than a turn that does not start.
    Effect.ignore({ log: true }),
  );

  return BeadsTold.of({
    text: Effect.fn("BeadsTold.text")(function* (book) {
      return agentNotesInstructions(book === null ? { kind: "none" } : yield* bookNotes(book));
    }),
    ofThread,
    state: Effect.fn("BeadsTold.state")(function* (threadId) {
      const notes = yield* ofThread(threadId);
      const answer = {
        state: "none",
        counts: null,
        problem: null,
        instructions:
          agentNotesInstructions(notes, threadId) ||
          "T3 Code knows of no notes here. The project's own rules hold.",
      } as const;
      if (notes?.kind === "declined") return { ...answer, state: "declined" };
      if (notes?.kind !== "book") return answer;
      if ("missing" in notes.reach) return { ...answer, state: notes.reach.missing };
      return yield* books.get(notes.bookId).pipe(
        Effect.flatMap(books.here),
        Effect.flatMap(({ folder }) => bd.counts(folder ?? "")),
        Effect.match({
          onFailure: ({ message }) => ({ ...answer, state: "trouble" as const, problem: message }),
          onSuccess: (counts) => ({ ...answer, state: "ready" as const, counts }),
        }),
      );
    }),
    change: Effect.fn("BeadsTold.change")(function* (session) {
      const notes = yield* ofThread(session.threadId);
      const book = agentNotesKey(notes);
      const before = (yield* readTold)[session.providerThreadId] ?? null;
      const actor = lacksThreadEnvironment(session.driver) ? session.threadId : undefined;
      return {
        note: session.hasStarted && before !== book ? agentNotesChange(notes, before, actor) : "",
        delivered: before === book ? Effect.void : keepTold(session.providerThreadId, book),
      };
    }),
  });
});

export const layer = Layer.effect(BeadsTold, make);
