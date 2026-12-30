// oxlint-disable effecttsgo/node-builtin-import -- only the native realpath gives one spelling per folder
import * as NodeFSP from "node:fs/promises";

import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { FilesystemFolderAddressError } from "@t3tools/contracts/filesystem";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as PayloadSigner from "../auth/PayloadSigner.ts";
import {
  isServerInternalFile,
  makeServerInternalRoots,
  type ServerInternalRoots,
} from "../auth/serverInternalPaths.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import { FOLDER_ROUTE_PREFIX } from "./folderPaths.ts";

const Claims = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), sessionId: AuthSessionId, root: Schema.String }),
);
const encodeClaims = Schema.encodeSync(Claims);
const decodeClaims = Schema.decodeUnknownSync(Claims);

export interface OpenedFolder {
  readonly token: string;
  readonly sessionId: AuthSessionId;
  readonly root: string;
  readonly internal: ServerInternalRoots;
}

/** Says nothing about the address: `ended` when its sign-in or right is gone, else `unknown`. */
export class FolderAddressRefused extends Schema.TaggedError<FolderAddressRefused>()(
  "FolderAddressRefused",
  { reason: Schema.Literals(["unknown", "ended"]) },
) {
  override get message(): string {
    return "This folder address does not work.";
  }
}

/**
 * Addresses that hand out one folder as WebDAV. An address is a key without an end of its own:
 * it names a session, and every request asks whether that one still lives and may change host files.
 */
export class FolderAddress extends Context.Service<
  FolderAddress,
  {
    /** The same for the same session and folder, so a file manager keeps one entry for it. */
    readonly issue: (
      sessionId: AuthSessionId,
      path: string,
    ) => Effect.Effect<string, FilesystemFolderAddressError>;
    readonly open: (token: string) => Effect.Effect<OpenedFolder, FolderAddressRefused>;
  }
>()("t3/folders/FolderAddress") {}

/** @public */
export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const sessions = yield* SessionStore.SessionStore;
  const signer = yield* PayloadSigner.make("folder-address-signing-key");
  const { roots } = yield* makeServerInternalRoots;

  const issue: FolderAddress["Service"]["issue"] = Effect.fn("FolderAddress.issue")(
    function* (sessionId, requested) {
      const refusal = new FilesystemFolderAddressError({
        message: "This folder cannot be opened.",
      });
      if (!path.isAbsolute(requested) || isNetworkPath(requested)) return yield* refusal;
      const root = yield* Effect.tryPromise({
        try: async () => {
          const isFile = !(await NodeFSP.stat(requested)).isDirectory();
          return await NodeFSP.realpath(isFile ? path.dirname(requested) : requested);
        },
        catch: () => refusal,
      });
      if (isNetworkPath(root) || isServerInternalFile(path, root, yield* roots)) {
        return yield* refusal;
      }
      const payload = base64UrlEncode(encodeClaims({ version: 1, sessionId, root }));
      const signature = yield* signer.sign(payload).pipe(Effect.mapError(() => refusal));
      return `${FOLDER_ROUTE_PREFIX}/${payload}.${signature}/`;
    },
  );

  const open: FolderAddress["Service"]["open"] = Effect.fn("FolderAddress.open")(function* (token) {
    const unknown = new FolderAddressRefused({ reason: "unknown" });
    const [payload, signature, ...rest] = token.split(".");
    if (!payload || !signature || rest.length > 0) return yield* unknown;
    const isOurs = yield* signer.verify(payload, signature).pipe(Effect.mapError(() => unknown));
    if (!isOurs) return yield* unknown;
    const { sessionId, root } = yield* Effect.try({
      try: () => decodeClaims(base64UrlDecodeUtf8(payload)),
      catch: () => unknown,
    });
    const session = yield* sessions.getLive(sessionId).pipe(Effect.mapError(() => unknown));
    if (Option.isNone(session) || !session.value.scopes.includes(AuthTerminalOperateScope)) {
      return yield* new FolderAddressRefused({ reason: "ended" });
    }
    // A folder that became a link since then leads somewhere nobody asked for.
    const real = yield* Effect.promise(() => NodeFSP.realpath(root).catch(() => null));
    if (real !== root) return yield* unknown;
    return { token, sessionId, root, internal: yield* roots };
  });

  return FolderAddress.of({ issue, open });
});

export const layer = Layer.effect(FolderAddress, make);
