// oxlint-disable effecttsgo/node-builtin-import -- exclusive creates, syncs and link-aware stats are missing from Effect's FileSystem
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { mediaFileRevision, openMediaFile, streamMediaFile } from "../assets/MediaFile.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { isDirectRouteRequest } from "../auth/utils.ts";
import * as ServerConfig from "../config.ts";
import { assetByteRange, downloadContentDisposition } from "../http.ts";
import { matchesIfNoneMatch } from "../httpConditional.ts";
import { allowLongUpload } from "../httpResponseErrorGuard.ts";
import * as ServerActivation from "../serverActivation.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as FolderAddress from "./FolderAddress.ts";
import {
  entryNames,
  FOLDER_ROUTE_PREFIX,
  holdsServerFiles,
  isEntryName,
  isServedPath,
  partialFileName,
  rawUrlPath,
  UPLOAD_ID,
} from "./folderPaths.ts";

const METHODS = "OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, DELETE, MOVE, COPY";
const LISTING_CONCURRENCY = 16;

/** File managers show the reason to the person, so it never has an address or a path in it. */
class FolderRefusal extends Schema.TaggedError<FolderRefusal>()("FolderRefusal", {
  status: Schema.Number,
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}
const isFolderRefusal = Schema.is(FolderRefusal);
const refusal = (status: number, reason: string) => new FolderRefusal({ status, reason });

const outside = refusal(403, "Not part of the opened folder");
const notFound = refusal(404, "Not found");
const parentMissing = refusal(409, "The folder for it is not there");
const alreadyThere = refusal(409, "Something with this name is already there");
const inUse = refusal(423, "The file is protected, or open in another program there");
const changedThere = refusal(412, "The file changed on the other computer");
const cutOff = refusal(400, "The upload was cut off");
const ended = refusal(403, "This address no longer works");

/** @public Windows says "not permitted" when another program holds the file. */
export function refusalOfFileError(cause: unknown, platform: NodeJS.Platform): FolderRefusal {
  if (isFolderRefusal(cause)) return cause;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
  switch (code) {
    case "ENOENT":
    case "ENOTDIR":
      return notFound;
    case "EBUSY":
    case "ETXTBSY":
      return inUse;
    case "EPERM":
    case "EACCES":
      return platform === "win32" ? inUse : refusal(403, "No permission for this there");
    case "ENOSPC":
    case "EDQUOT":
    case "EFBIG":
      return refusal(507, "No space left there");
    case "EEXIST":
    case "ENOTEMPTY":
    case "EISDIR":
      return alreadyThere;
    case "EXDEV":
      return refusal(409, "Cannot move this to another disk. Copy it instead");
    case "EINVAL":
    case "ENAMETOOLONG":
      return refusal(400, "This name is not possible there");
    case "ECONNRESET":
    case "ERR_STREAM_PREMATURE_CLOSE":
      return cutOff;
    default:
      return refusal(500, "The other computer could not do this");
  }
}

interface Entry {
  /** Where the name itself is; for a link, the link. */
  readonly path: string;
  /** What it leads to. Checked to be in the folder. */
  readonly real: string;
  readonly isLink: boolean;
  readonly stat: NodeFS.BigIntStats | null;
}
interface Target {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly folder: FolderAddress.OpenedFolder;
  readonly names: ReadonlyArray<string>;
}

/** Has the time of the last change too: programs often set the modification time back. */
const etagOf = (stat: NodeFS.BigIntStats) => `"${mediaFileRevision(stat)}"`;
const stampOf = (stat: NodeFS.BigIntStats | null) => (stat === null ? null : etagOf(stat));
const modeOf = (stat: NodeFS.BigIntStats) => Number(stat.mode & 0o7777n);

const Note = Schema.fromJsonString(
  Schema.Struct({
    partial: Schema.String,
    /** The existing file that is being filled from the complete partial file. */
    target: Schema.optionalKey(Schema.String),
    /** How a failed attempt left the target. Whoever changed it since then has the last word. */
    left: Schema.optionalKey(Schema.String),
  }),
);
const encodeNote = Schema.encodeSync(Note);
const decodeNote = Schema.decodeUnknownOption(Note);

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store, no-transform",
  // A file is a download, never a page on this server's own origin.
  "content-security-policy": "default-src 'none'; sandbox",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
const reply = (status: number, headers: Record<string, string> = {}, statusText?: string) =>
  HttpServerResponse.empty({ status, statusText, headers: { ...PRIVATE_HEADERS, ...headers } });

const describe = (
  token: string,
  { stat }: Entry,
  names: ReadonlyArray<string>,
  displayName = "",
) => {
  if (stat === null || !(stat.isDirectory() || stat.isFile())) return "";
  const isFolder = stat.isDirectory();
  const place = names.map((name) => `${encodeURIComponent(name)}/`).join("");
  const href = `${FOLDER_ROUTE_PREFIX}/${token}/${isFolder ? place : place.slice(0, -1)}`;
  const kind = isFolder
    ? "<D:resourcetype><D:collection/></D:resourcetype>"
    : `<D:resourcetype/><D:getcontentlength>${stat.size}</D:getcontentlength><D:getetag>${etagOf(stat)}</D:getetag>`;
  // Without a name of its own, the opened folder would show its key as the window's title.
  const title = displayName
    .replace(/\p{C}/gu, "")
    .replace(/[&<>]/g, (character) => `&#${character.charCodeAt(0)};`);
  const shown = title && `<D:displayname>${title}</D:displayname>`;
  return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${shown}${kind}<D:getlastmodified>${stat.mtime.toUTCString()}</D:getlastmodified><D:creationdate>${stat.birthtime.toISOString()}</D:creationdate></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
};

const checkConditions = Effect.fnUntraced(function* (
  { headers, method }: HttpServerRequest.HttpServerRequest,
  { stat }: Entry,
) {
  // Only locks use this one, and there are none here.
  if (headers.if !== undefined) return yield* changedThere;
  const etag = stat === null ? undefined : stat.isFile() ? etagOf(stat) : '""';
  const unmodifiedSince = Date.parse(headers["if-unmodified-since"] ?? "");
  if (
    headers["if-match"] === undefined &&
    stat !== null &&
    Math.trunc(stat.mtime.getTime() / 1000) * 1000 > unmodifiedSince
  ) {
    return yield* changedThere;
  }
  if (headers["if-match"] !== undefined && !matchesIfNoneMatch(headers["if-match"], etag)) {
    return yield* changedThere;
  }
  if (method !== "GET" && method !== "HEAD" && matchesIfNoneMatch(headers["if-none-match"], etag))
    return yield* refusal(412, alreadyThere.reason);
});

const makeHandler = Effect.gen(function* () {
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const addresses = yield* FolderAddress.FolderAddress;
  const sessions = yield* SessionStore.SessionStore;
  // One for all folders: a file can be reached through several, and a folder above it can be renamed.
  const changes = yield* Semaphore.make(1);
  const notesDir = path.join(config.stateDir, "folder-uploads");

  const io = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (cause) => refusalOfFileError(cause, platform) });
  const lstat = (file: string) => io(() => NodeFSP.lstat(file, { bigint: true }));

  // Each partial file is noted before it exists, so the next start removes those and no others.
  const running = new Set<string>();
  const unfinished = new Set<string>();
  const removePartial = async (id: string, partial: string) => {
    await NodeFSP.rm(partial, { recursive: true, force: true });
    await NodeFSP.rm(path.join(notesDir, id), { force: true });
  };
  const replaceNote = async (id: string, note: typeof Note.Type) => {
    const draft = path.join(notesDir, `${id}.new`);
    await NodeFSP.writeFile(draft, encodeNote(note), { flush: true });
    await NodeFSP.rename(draft, path.join(notesDir, id));
  };
  const fill = async (target: NodeFSP.FileHandle, partial: string, onStart = () => {}) => {
    const { size } = await NodeFSP.stat(partial);
    const { size: oldSize } = await target.stat();
    // Takes the space first: with a full disk, no old byte is gone yet.
    if (size > oldSize) {
      await target.truncate(size).catch(async (cause) => {
        await target.truncate(oldSize);
        throw cause;
      });
    }
    onStart();
    await NodeFSP.writeFile(target, NodeFS.createReadStream(partial));
    await target.truncate(size);
    await target.sync();
  };
  /**
   * Puts a complete partial file in its place. On Windows a rename would give an existing file the
   * rights of the new one and drop its other streams, so there it is filled instead. A stop in the
   * middle is made good at the next start, from the partial file.
   */
  const place = async (partial: string, to: string, replaced: NodeFS.BigIntStats | null) => {
    if (replaced === null || platform !== "win32") return NodeFSP.rename(partial, to);
    const id = path.basename(partial).slice(1, 37);
    // Fails while another program does not let anybody write to it.
    const target = await NodeFSP.open(to, "r+");
    try {
      await replaceNote(id, { partial, target: to })
        .then(() => fill(target, partial, () => unfinished.add(id)))
        .finally(() => target.close());
      unfinished.delete(id);
    } catch (cause) {
      if (unfinished.has(id)) {
        const left = etagOf(await NodeFSP.lstat(to, { bigint: true }));
        await replaceNote(id, { partial, target: to, left });
      }
      throw cause;
    }
  };
  const finishLeftover = async (id: string) => {
    const note = Option.getOrNull(
      decodeNote(await NodeFSP.readFile(path.join(notesDir, id), "utf8")),
    );
    if (note === null || path.basename(note.partial) !== partialFileName(id)) return;
    // A folder that is away, such as an unplugged disk, keeps its note for the next start.
    await NodeFSP.stat(path.dirname(note.target ?? note.partial));
    const found =
      note.target === undefined
        ? null
        : await NodeFSP.lstat(note.target, { bigint: true }).catch(() => null);
    if (
      note.target !== undefined &&
      found !== null &&
      (note.left ?? etagOf(found)) === etagOf(found)
    ) {
      const target = await NodeFSP.open(note.target, "r+");
      await fill(target, note.partial).finally(() => target.close());
    }
    await removePartial(id, note.partial);
  };
  const removeLeftovers = Effect.promise(async () => {
    for (const id of await NodeFSP.readdir(notesDir).catch(() => [])) {
      if (UPLOAD_ID.test(id)) await finishLeftover(id).catch(() => undefined);
    }
  });
  const withPartial = <A, E, R>(
    to: string,
    replaced: NodeFS.BigIntStats | null,
    use: (partial: string) => Effect.Effect<A, E, R>,
  ) => {
    const id = NodeCrypto.randomUUID();
    // Only the user reads the state folder, while a new file has the rights of the folder it is in.
    const parent = replaced !== null && platform === "win32" ? notesDir : path.dirname(to);
    const partial = path.join(parent, partialFileName(id));
    return Effect.acquireUseRelease(
      changes.withPermit(
        io(async () => {
          await NodeFSP.mkdir(notesDir, { recursive: true });
          await NodeFSP.writeFile(path.join(notesDir, id), encodeNote({ partial }));
          running.add(partial);
        }),
      ),
      () => use(partial),
      () =>
        Effect.promise(async () => {
          running.delete(partial);
          if (!unfinished.has(id)) await removePartial(id, partial).catch(() => undefined);
        }),
    );
  };
  /** Moved or deleted now, the folder would take a partial file along that its note no longer finds. */
  const checkNoneSaving = (entry: Entry) =>
    [...running].some((partial) => isWithinRoot(path, partial, entry.path))
      ? Effect.fail(refusal(423, "Something is just being saved in this folder"))
      : Effect.void;

  /** One name in a folder that was itself found this way. */
  const step = Effect.fnUntraced(function* (
    folder: FolderAddress.OpenedFolder,
    parent: string,
    name: string,
  ) {
    const at = path.join(parent, name);
    const found = yield* lstat(at).pipe(
      Effect.catchIf(
        (error) => error.status === 404,
        () => Effect.succeed(null),
      ),
    );
    if (found === null) {
      if (!isServedPath(path, at, folder)) return yield* outside;
      return { path: at, real: at, isLink: false, stat: null } satisfies Entry;
    }
    const isLink = found.isSymbolicLink();
    // Following a link can make Windows sign in to another computer with the user's password.
    if (isLink && platform === "win32") return yield* outside;
    const real = yield* io(() => NodeFSP.realpath(at)).pipe(Effect.mapError(() => outside));
    if (!isServedPath(path, real, folder)) return yield* outside;
    const stat = isLink ? yield* lstat(real) : found;
    return { path: isLink ? at : real, real, isLink, stat } satisfies Entry;
  });

  const locate = Effect.fnUntraced(function* (
    folder: FolderAddress.OpenedFolder,
    names: ReadonlyArray<string>,
    missing: FolderRefusal,
  ) {
    const { root } = folder;
    let entry: Entry = { path: root, real: root, isLink: false, stat: yield* lstat(root) };
    for (const name of names) {
      if (!entry.stat?.isDirectory()) return yield* missing;
      entry = yield* step(folder, entry.real, name);
    }
    return entry;
  });

  /** A rename would also replace a file that its owner made read-only. */
  const checkReplaceable = Effect.fnUntraced(function* ({ stat, real }: Entry) {
    if (stat === null) return;
    if (!stat.isFile()) return yield* alreadyThere;
    yield* io(() => NodeFSP.access(real, NodeFSP.constants.W_OK));
  });

  /** Fails as soon as the sign-in behind the address ends, also in the middle of a long transfer. */
  const untilEnded = ({ sessionId }: FolderAddress.OpenedFolder) =>
    sessions.awaitInvalidation(sessionId).pipe(Effect.ignore, Effect.andThen(Effect.fail(ended)));

  /** The last step of a change. Much can have changed since it began, the sign-in included. */
  const commit = <A, E, R>({ token }: FolderAddress.OpenedFolder, change: Effect.Effect<A, E, R>) =>
    addresses.open(token).pipe(
      Effect.mapError(() => ended),
      Effect.andThen(change),
      changes.withPermit,
      Effect.uninterruptible,
    );

  const list = Effect.fnUntraced(function* ({ request, folder, names }: Target) {
    const { depth } = request.headers;
    if (depth !== "0" && depth !== "1") return yield* refusal(403, "Ask for one folder at a time");
    const entry = yield* locate(folder, names, notFound);
    if (entry.stat === null) return yield* notFound;
    const found =
      depth === "1" && entry.stat.isDirectory() ? yield* io(() => NodeFSP.readdir(entry.real)) : [];
    const inside = yield* Effect.forEach(
      found.filter((name) => name.isWellFormed() && isEntryName(name, platform)),
      (name) =>
        step(folder, entry.real, name).pipe(
          Effect.map((child) => describe(folder.token, child, [...names, name])),
          // Gone in the meantime, unreadable, or not part of the folder.
          Effect.orElseSucceed(() => ""),
        ),
      { concurrency: LISTING_CONCURRENCY },
    );
    const own = names.length === 0 ? path.basename(folder.root) || folder.root : undefined;
    const entries = describe(folder.token, entry, names, own) + inside.join("");
    return HttpServerResponse.text(
      `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${entries}</D:multistatus>`,
      { status: 207, contentType: "application/xml; charset=utf-8", headers: PRIVATE_HEADERS },
    );
  });

  const read = Effect.fnUntraced(function* ({ request, folder, names }: Target) {
    const entry = yield* locate(folder, names, notFound);
    if (entry.stat === null) return yield* notFound;
    if (!entry.stat.isFile()) return yield* refusal(405, "Not a file");
    const file = yield* openMediaFile(entry.real).pipe(
      Effect.mapError(({ cause }) => refusalOfFileError(cause, platform)),
    );
    if (file === null) return yield* refusal(409, "The file is just being replaced");
    yield* checkConditions(request, { ...entry, stat: file.info });
    const { size, mtime } = file.info;
    const etag = etagOf(file.info);
    const headers = {
      ...PRIVATE_HEADERS,
      etag,
      "accept-ranges": "bytes",
      "last-modified": mtime.toUTCString(),
      "content-type": "application/octet-stream",
      "content-disposition": downloadContentDisposition(names.at(-1)),
    };
    if (matchesIfNoneMatch(request.headers["if-none-match"], etag)) return reply(304, headers);
    const { range: asked, "if-range": ifRange = etag } = request.headers;
    const range =
      request.method === "GET" && asked !== undefined && ifRange === etag
        ? assetByteRange(asked, size)
        : null;
    if (range?._tag === "Unsatisfiable") {
      return reply(416, { "content-range": `bytes */${size}` });
    }
    const length = range?.bytesToRead ?? size;
    const body = streamMediaFile(file, range?.offset ?? 0n, length);
    const options = {
      status: range === null ? 200 : 206,
      headers: {
        ...headers,
        "content-length": String(length),
        ...(range === null ? {} : { "content-range": range.contentRange }),
      },
    };
    return request.method === "HEAD" || body === null
      ? HttpServerResponse.empty(options)
      : HttpServerResponse.stream(body.pipe(Stream.interruptWhen(untilEnded(folder))), options);
  });

  /** Writes the request's body to a new file, with the mode of the one it will replace. */
  const receive = Effect.fnUntraced(function* (
    { request, folder }: Target,
    partial: string,
    replaced: NodeFS.BigIntStats | null,
  ) {
    const incoming = NodeHttpServerRequest.toIncomingMessage(request);
    let written: Promise<void> = Promise.resolve();
    yield* Effect.acquireUseRelease(
      io(() => NodeFSP.open(partial, "wx", replaced === null ? 0o666 : 0o600)),
      (handle) =>
        Effect.gen(function* () {
          allowLongUpload(incoming);
          const body = Effect.tryPromise({
            try: (signal) => {
              signal.addEventListener("abort", () => incoming.destroy());
              // Left open when the disk is full, so that the answer still arrives.
              const chunks = incoming.iterator({ destroyOnReturn: false });
              written = NodeFSP.writeFile(handle, chunks);
              return written;
            },
            catch: (cause) => refusalOfFileError(cause, platform),
          });
          yield* Effect.raceFirst(body, untilEnded(folder));
          if (!incoming.complete) return yield* cutOff;
          yield* io(async () => {
            if (replaced !== null) await handle.chmod(modeOf(replaced));
            await handle.sync();
          });
        }),
      // The writer has to be done with the file before it is closed and removed.
      (handle) => Effect.promise(() => written.catch(() => undefined).then(() => handle.close())),
    );
  });

  const write = Effect.fnUntraced(function* (target: Target) {
    const { request, folder, names } = target;
    // Taken for the whole file, a part would destroy the rest.
    if (request.headers["content-range"] !== undefined) {
      return yield* refusal(400, "Only whole files can be saved");
    }
    const check = Effect.gen(function* () {
      const entry = yield* locate(folder, names, parentMissing);
      yield* checkConditions(request, entry);
      yield* checkReplaceable(entry);
      return entry;
    });
    const { real, stat } = yield* check;
    return yield* withPartial(
      real,
      stat,
      Effect.fnUntraced(function* (partial) {
        yield* receive(target, partial, stat);
        return yield* commit(
          folder,
          Effect.gen(function* () {
            const now = yield* check;
            if (now.real !== real) return yield* parentMissing;
            // Someone there saved it during the upload, and nobody has seen that text here.
            if (stampOf(now.stat) !== stampOf(stat)) return yield* changedThere;
            yield* io(() => place(partial, real, stat));
            return reply(now.stat === null ? 201 : 204, { etag: etagOf(yield* lstat(real)) });
          }),
        );
      }),
    );
  });

  const makeFolder = Effect.fnUntraced(function* ({ request, folder, names }: Target) {
    const { "content-length": length = "0", "transfer-encoding": encoding } = request.headers;
    if (length !== "0" || encoding !== undefined) {
      return yield* refusal(415, "A new folder takes no content");
    }
    const entry = yield* locate(folder, names, parentMissing);
    if (entry.stat !== null) return yield* refusal(405, alreadyThere.reason);
    yield* io(() => NodeFSP.mkdir(entry.path));
    return reply(201);
  });

  const remove = Effect.fnUntraced(function* ({ request, folder, names }: Target) {
    if (names.length === 0) return yield* refusal(403, "The opened folder itself stays");
    const deletion = Effect.gen(function* () {
      const entry = yield* locate(folder, names, notFound);
      if (entry.stat === null) return yield* notFound;
      if (holdsServerFiles(path, entry.real, folder.internal)) return yield* outside;
      yield* checkConditions(request, entry);
      yield* checkNoneSaving(entry);
      // Takes away a link, never what it leads to.
      yield* io(() => NodeFSP.rm(entry.path, { recursive: true }));
      return reply(204);
    });
    return yield* commit(folder, deletion);
  });

  const transfer = Effect.fnUntraced(function* ({ request, folder, names }: Target) {
    const isMove = request.method === "MOVE";
    const { destination = "", overwrite } = request.headers;
    const base = `${FOLDER_ROUTE_PREFIX}/${folder.token}/`;
    const target = rawUrlPath(destination);
    if (!target.startsWith(base)) return yield* outside;
    const targets = entryNames(target.slice(base.length), platform);
    if (targets === null) return yield* refusal(400, "This name is not possible there");
    const newName = targets.at(-1);
    if (names.length === 0 || newName === undefined) {
      return yield* refusal(403, "The opened folder itself stays");
    }
    const check = Effect.gen(function* () {
      const from = yield* locate(folder, names, notFound);
      if (from.stat === null) return yield* notFound;
      const isFolder = from.stat.isDirectory();
      if (!isFolder && !from.stat.isFile()) return yield* outside;
      if (holdsServerFiles(path, from.real, folder.internal)) return yield* outside;
      yield* checkConditions(request, from);
      if (isMove) yield* checkNoneSaving(from);
      const to = yield* locate(folder, targets, parentMissing);
      const oldName = path.basename(from.path);
      // Where letter case does not count, the new name already finds the file.
      if (
        isMove &&
        !from.isLink &&
        to.path === from.path &&
        newName !== oldName &&
        newName.toLowerCase() === oldName.toLowerCase()
      ) {
        return { from: from.path, to: path.join(path.dirname(from.path), newName), replaced: null };
      }
      if (to.real === from.real || isWithinRoot(path, to.path, from.real)) {
        return yield* refusal(403, "It cannot go onto or into itself");
      }
      if (to.stat !== null && overwrite?.toUpperCase() === "F") {
        return yield* refusal(412, alreadyThere.reason);
      }
      // Replacing a folder would delete what only the old one has.
      if (to.stat !== null && isFolder) return yield* alreadyThere;
      yield* checkReplaceable(to);
      return { from: isMove ? from.path : from.real, to: to.path, replaced: to.stat };
    });
    if (isMove) {
      const move = Effect.gen(function* () {
        const { from, to, replaced } = yield* check;
        yield* io(() => NodeFSP.rename(from, to));
        return reply(replaced === null ? 201 : 204);
      });
      return yield* commit(folder, move);
    }
    const { from, to, replaced } = yield* check;
    return yield* withPartial(
      to,
      replaced,
      Effect.fnUntraced(function* (partial) {
        yield* io(async () => {
          await NodeFSP.cp(from, partial, {
            recursive: true,
            errorOnExist: true,
            force: false,
            // Resolved links would get another meaning. The copies are checked like all others.
            verbatimSymlinks: true,
            filter: (source) => isEntryName(path.basename(source), "linux"),
          });
          if (replaced !== null) await NodeFSP.chmod(partial, modeOf(replaced));
        });
        const placing = Effect.gen(function* () {
          const now = yield* check;
          if (now.to !== to) return yield* parentMissing;
          if (stampOf(now.replaced) !== stampOf(replaced)) return yield* changedThere;
          yield* io(() => place(partial, to, replaced));
          return reply(replaced === null ? 201 : 204);
        });
        return yield* commit(folder, placing);
      }),
      // An interrupted copy goes on in the system, so nothing may clean up before it is done.
    ).pipe(Effect.uninterruptible);
  });

  yield* ServerActivation.forkParked(changes.withPermit(removeLeftovers));

  const answer = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
    if (!isDirectRouteRequest(request)) {
      return yield* refusal(403, "Folders open over a direct connection only");
    }
    const place = rawUrlPath(request.url).slice(FOLDER_ROUTE_PREFIX.length + 1);
    const [token = "", ...rest] = place.split("/");
    const folder = yield* addresses
      .open(token)
      .pipe(Effect.mapError(({ reason }) => (reason === "ended" ? ended : notFound)));
    if (request.method === "OPTIONS") {
      return reply(200, { dav: "1", allow: METHODS, "ms-author-via": "DAV" });
    }
    const names = entryNames(rest.join("/"), platform);
    if (names === null) return yield* refusal(400, "This name is not possible there");
    const target = { request, folder, names };
    switch (request.method as string) {
      case "PROPFIND":
        return yield* list(target);
      case "GET":
      case "HEAD":
        return yield* read(target);
      case "PUT":
        return yield* write(target);
      case "MKCOL":
        return yield* makeFolder(target);
      case "DELETE":
        return yield* remove(target);
      case "MOVE":
      case "COPY":
        return yield* transfer(target);
      default:
        return reply(405, { allow: METHODS });
    }
  });

  return HttpServerRequest.HttpServerRequest.pipe(
    Effect.flatMap(answer),
    Effect.catchTags({
      FolderRefusal: ({ status, reason }) => Effect.succeed(reply(status, {}, reason)),
    }),
    // The address is a key, and it stands in the URL and in `Destination`.
    Effect.withTracerEnabled(false),
  );
});

export const layer = Layer.unwrap(
  Effect.map(makeHandler, (handler) =>
    HttpRouter.add("*", `${FOLDER_ROUTE_PREFIX}/*`, handler, { redactedParams: ["*"] }),
  ),
);
