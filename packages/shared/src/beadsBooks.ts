import {
  BeadsBook,
  type BeadsBookId,
  BeadsGone,
  type BeadsOwner,
  BeadsSend,
  BeadsServer,
  type BeadsServerId,
} from "@t3tools/contracts/beads";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import {
  type BeadsEntryKey,
  beadsEntryKey,
  type EverywhereSettings,
  parseBeadsEntryKey,
} from "@t3tools/contracts/everywhereSettings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { EVERYWHERE, setEverywhereEntry } from "./everywhereSettings.ts";
import {
  NO_PROJECT_KEY,
  pinToken,
  readWorkspaceRecords,
  type WorkspaceRecord,
} from "./workspaces.ts";

const decodeBook = Schema.decodeUnknownOption(BeadsBook);
const decodeServer = Schema.decodeUnknownOption(BeadsServer);
const decodeSend = Schema.decodeUnknownOption(BeadsSend);
const decodeGone = Schema.decodeUnknownOption(BeadsGone);
const decodeMachines = Schema.decodeUnknownOption(Schema.Array(Schema.String));

/** The same on every computer, so two that set notes up for one owner mean one book. */
export const beadsBookId = (owner: BeadsOwner): BeadsBookId =>
  pinToken(owner.kind === "project" ? `project/${owner.key}` : `${owner.kind}/${owner.id}`);

/** A book as the entries hold it. */
export interface BookRecord extends BeadsBook {
  readonly id: BeadsBookId;
  /** Machines the user took out. Every other one with a folder of the owner takes part. */
  readonly without: ReadonlySet<string>;
  readonly send: BeadsSend;
  /** Set once its group or workspace is gone: no session writes to it any more. */
  readonly gone: BeadsGone | null;
}

export function readBeadsBooks(entries: EverywhereSettings): ReadonlyArray<BookRecord> {
  return Object.entries(entries).flatMap(([key, { value }]) => {
    const parsed = value === undefined ? null : parseBeadsEntryKey(key);
    if (parsed === null || !("bookId" in parsed) || parsed.fact !== "book") return [];
    const book = Option.getOrUndefined(decodeBook(value));
    if (book === undefined) return [];
    const id = parsed.bookId;
    const fact = (name: Extract<BeadsEntryKey, { bookId: string }>["fact"]) =>
      entries[beadsEntryKey({ bookId: id, fact: name })]?.value;
    return [
      {
        ...book,
        id,
        without: new Set(Option.getOrElse(decodeMachines(fact("without")), () => [])),
        send: Option.getOrElse(decodeSend(fact("send")), () => "turn" as const),
        gone: goneOf(entries, book.owner, Option.getOrNull(decodeGone(fact("gone")))),
      },
    ];
  });
}

/** A workspace says itself that it was deleted. For a group only the note of the app that did it does. */
function goneOf(
  entries: EverywhereSettings,
  owner: BeadsOwner,
  noted: BeadsGone | null,
): BeadsGone | null {
  if (owner.kind !== "workspace") return noted;
  if (entries[`workspace.${owner.id}.deleted`]?.value === true) return noted ?? "ask";
  // Brought back before anything became of its notes.
  return noted === "ask" ? null : noted;
}

export const readBeadsServers = (
  entries: EverywhereSettings,
): ReadonlyMap<BeadsServerId, BeadsServer> =>
  new Map(
    Object.entries(entries).flatMap(([key, { value }]) => {
      const parsed = value === undefined ? null : parseBeadsEntryKey(key);
      const server = Option.getOrUndefined(decodeServer(value));
      return parsed === null || !("serverId" in parsed) || server === undefined
        ? []
        : [[parsed.serverId, server] as const];
    }),
  );

/** Whether a machine is meant to use a book, if it has a folder of its owner. */
export const takesPart = (book: BookRecord, machineId: string): boolean =>
  book.place.kind === "machine" ? book.place.machine === machineId : !book.without.has(machineId);

/**
 * What an entry asks of a machine. What a machine says about a book has it too, so an answer from before
 * a change is told from one after it.
 */
export const bookSign = (book: BookRecord, machineId: string): string =>
  pinToken(canonicalizeJson([book.place, book.database, takesPart(book, machineId)]));

export interface BookProject {
  readonly machineId: string;
  readonly projectId: string;
  /** `everywhereProjectKey` as it is now. */
  readonly key: string;
}

const isCopyOf = (
  copies: ReadonlyArray<{ readonly machine: string; readonly projectId: string }>,
  { machineId, projectId }: BookProject,
) => copies.some((copy) => copy.machine === machineId && copy.projectId === projectId);

/** A project's own book, also when a repository gave it another key since. */
export function bookOfProject(
  books: ReadonlyArray<BookRecord>,
  project: BookProject,
): BookRecord | null {
  const ofProjects = books.flatMap((book) =>
    book.owner.kind === "project" ? [{ book, owner: book.owner }] : [],
  );
  const found =
    ofProjects.find(({ owner }) => owner.key === project.key) ??
    ofProjects.find(({ owner }) => isCopyOf(owner.copies, project));
  return found?.book ?? null;
}

export interface BookSession {
  readonly machineId: string;
  /** The session and what it was started from, itself first. */
  readonly threadIds: ReadonlyArray<string>;
  /** Its own group, or the one of what it was started from. */
  readonly groupId: string | null;
  /** Null for a session without a project. */
  readonly project: Omit<BookProject, "machineId"> | null;
}

/** "thread" when the session itself was added, "project" when its project is in the workspace. */
function membership(workspace: WorkspaceRecord, session: BookSession): "thread" | "project" | null {
  const items = session.threadIds.map((id) => `${session.machineId}/${id}`);
  if (items.some((item) => workspace.hidden.has(item))) return null;
  if (items.some((item) => workspace.threads.has(item))) return "thread";
  const { project } = session;
  const holdsProject = workspace.projects.some(({ key, copies }) =>
    project === null
      ? key === NO_PROJECT_KEY
      : key === project.key || isCopyOf(copies, { ...project, machineId: session.machineId }),
  );
  return holdsProject ? "project" : null;
}

/**
 * The one book a session writes to: its group's, else its workspace's, else its project's; null
 * without any. Of several workspaces one it was added to itself comes first, then the lower id,
 * so that every machine and app takes the same.
 */
export function bookOfSession(
  entries: EverywhereSettings,
  session: BookSession,
): BookRecord | null {
  const books = readBeadsBooks(entries);
  const inUse = books.filter(({ gone }) => gone === null);
  const ofGroup = inUse.find(({ owner }) => owner.kind === "group" && owner.id === session.groupId);
  if (ofGroup !== undefined) return ofGroup;
  const ofWorkspaces = new Map(
    inUse.flatMap((book) =>
      book.owner.kind === "workspace" ? [[book.owner.id, book] as const] : [],
    ),
  );
  const [ofWorkspace] =
    ofWorkspaces.size === 0
      ? []
      : readWorkspaceRecords(entries)
          .flatMap((workspace) => {
            const book = ofWorkspaces.get(workspace.id);
            const by = book === undefined ? null : membership(workspace, session);
            return book === undefined || by === null ? [] : [{ book, by }];
          })
          .sort(
            (left, right) =>
              Number(left.by === "project") - Number(right.by === "project") ||
              (left.book.id < right.book.id ? -1 : 1),
          );
  if (ofWorkspace !== undefined) return ofWorkspace.book;
  return session.project === null
    ? null
    : bookOfProject(inUse, { ...session.project, machineId: session.machineId });
}

const write = (
  entries: EverywhereSettings,
  key: BeadsEntryKey,
  value: Schema.Json | undefined,
  now: number,
) => setEverywhereEntry(entries, beadsEntryKey(key), EVERYWHERE, value, { now });

/** Forgets a fact that was ever set, and leaves no trace of one that was not. */
const forget = (entries: EverywhereSettings, key: BeadsEntryKey, now: number) =>
  entries[beadsEntryKey(key)]?.value === undefined ? entries : write(entries, key, undefined, now);

/** A new book, or an old one at another place. */
export function noteBook(
  entries: EverywhereSettings,
  book: BeadsBook,
  now: number,
): EverywhereSettings {
  const bookId = beadsBookId(book.owner);
  const noted = write(entries, { bookId, fact: "book" }, { ...book }, now);
  return forget(forget(noted, { bookId, fact: "declined" }, now), { bookId, fact: "gone" }, now);
}

/** The user stopped using it. The notes stay where they are. */
export const dropBook = (
  entries: EverywhereSettings,
  bookId: BeadsBookId,
  now: number,
): EverywhereSettings =>
  (["without", "send", "gone"] as const).reduce(
    (current, fact) => forget(current, { bookId, fact }, now),
    write(entries, { bookId, fact: "book" }, undefined, now),
  );

/** One fact at a time, so two computers that change different things both win. */
export type BookChange =
  | { readonly fact: "without"; readonly value: ReadonlyArray<string> }
  | { readonly fact: "send"; readonly value: BeadsSend }
  | { readonly fact: "gone"; readonly value: BeadsGone };

export const changeBook = (
  entries: EverywhereSettings,
  bookId: BeadsBookId,
  { fact, value }: BookChange,
  now: number,
): EverywhereSettings =>
  write(entries, { bookId, fact }, typeof value === "string" ? value : [...value], now);

/** The user wants no notes for this project, so nothing offers them again. */
export const declineNotes = (
  entries: EverywhereSettings,
  owner: BeadsOwner,
  now: number,
): EverywhereSettings =>
  write(entries, { bookId: beadsBookId(owner), fact: "declined" }, true, now);

export const areNotesDeclined = (entries: EverywhereSettings, owner: BeadsOwner): boolean =>
  entries[beadsEntryKey({ bookId: beadsBookId(owner), fact: "declined" })]?.value === true;

/** Undefined forgets it. Nothing on the server changes. */
export const noteServer = (
  entries: EverywhereSettings,
  serverId: BeadsServerId,
  server: BeadsServer | undefined,
  now: number,
): EverywhereSettings =>
  write(entries, { serverId }, server === undefined ? undefined : { ...server }, now);

/**
 * A name as a database has it: small letters, digits and single `-`, with a letter first. Null when
 * nothing of it is left.
 */
export function notesName(text: string, maxLength = 30): string | null {
  const name = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, maxLength)
    .replace(/-+$/, "");
  return name === "" ? null : name;
}
