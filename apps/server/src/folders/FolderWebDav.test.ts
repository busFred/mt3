// oxlint-disable effecttsgo/node-builtin-import -- raw requests and files show what a client could reach
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeStreamConsumers from "node:stream/consumers";
import * as NodeUtil from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationReadScope, AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerHttp from "../http.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as FolderAddress from "./FolderAddress.ts";
import * as FolderWebDav from "./FolderWebDav.ts";

const fsPromises = process.getBuiltinModule("node:fs/promises");

interface Answer {
  readonly status: number;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}
type Headers = Record<string, string>;

const isPartial = (name: string) => name.endsWith(".t3-part");

/** Resolves once the names in a folder fit, told by the system's own change events. */
const untilNames = async (folder: string, fits: (names: ReadonlyArray<string>) => boolean) => {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const look = () =>
    void NodeFSP.readdir(folder).then((names) => (fits(names) ? resolve() : undefined), reject);
  const watcher = NodeFS.watch(folder, look);
  look();
  await promise.finally(() => watcher.close());
};

/** A server with its state in `home`, which a second start finds again. */
const startServer = Effect.fn("startServer")(function* (
  home: string,
  platform: NodeJS.Platform = "linux",
) {
  const recorded: unknown[] = [];
  const layerConfig = ServerConfig.layerTest(process.cwd(), home);
  const config = Context.get(yield* Layer.build(layerConfig), ServerConfig.ServerConfig);
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      recorded.push(span);
      return span;
    },
  });
  const services = yield* Layer.build(
    HttpRouter.serve(
      FolderWebDav.layer.pipe(
        Layer.provide(ServerHttp.layerBrowserApiCors),
        Layer.provide(Layer.succeed(HostProcess.Platform, platform)),
      ),
      { disableListenLog: true, middleware: ServerHttp.withoutFolderRequestLogs },
    ).pipe(
      ServerHttp.withUntracedRequests,
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(FolderAddress.layer),
      Layer.provideMerge(SessionStore.layer),
      Layer.provide(SqlitePersistence.layerFromPath(config.dbPath)),
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(
        Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("folders-test")),
        }),
      ),
      Layer.provide(layerConfig),
      Layer.provide(Layer.succeed(Tracer.Tracer, tracer)),
      Layer.provide(
        Logger.layer([Logger.make((entry) => recorded.push(entry.message, entry.cause))]),
      ),
    ),
  );
  const sessions = Context.get(services, SessionStore.SessionStore);
  const addresses = Context.get(services, FolderAddress.FolderAddress);
  const { address } = Context.get(services, HttpServer.HttpServer);
  const port = new URL(HttpServer.formatAddress(address)).port;
  const begin = (method: string, path: string, headers: Headers = {}) =>
    NodeHttp.request({ host: "127.0.0.1", port, method, path, headers, agent: false });
  /** `path` goes out as it is written; a client library would tidy it up. */
  const send = (method: string, path: string, headers: Headers = {}, body?: string) =>
    Effect.promise(async () => {
      const request = begin(method, path, headers);
      const { promise, resolve, reject } = Promise.withResolvers<NodeHttp.IncomingMessage>();
      request.on("response", resolve).on("error", reject).end(body);
      const response = await promise;
      const chunks: Buffer[] = [];
      for await (const chunk of response) chunks.push(chunk as Buffer);
      return {
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks).toString(),
      } satisfies Answer;
    });
  const signIn = (scopes = [AuthOrchestrationReadScope, AuthTerminalOperateScope]) =>
    sessions.issue({ scopes }).pipe(Effect.map(({ sessionId }) => sessionId));
  return { config, sessions, addresses, recorded, begin, send, signIn };
});

const makeHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-folders-" }));
  const root = NodePath.join(base, "open");
  yield* fs.makeDirectory(NodePath.join(root, "sub"), { recursive: true });
  return { base, home: NodePath.join(base, "home"), root };
});

/** One opened folder; `status` sends a request below it and gives the status alone. */
const setupOn = Effect.fnUntraced(function* (platform: NodeJS.Platform) {
  const { base, home, root } = yield* makeHome;
  const server = yield* startServer(home, platform);
  const sessionId = yield* server.signIn();
  const url = yield* server.addresses.issue(sessionId, root);
  const at = (...names: string[]) => NodePath.join(root, ...names);
  const status = (method: string, path: string, headers?: Headers, body?: string) =>
    server.send(method, url + path, headers, body).pipe(Effect.map((answer) => answer.status));
  const send = (method: string, path: string, headers?: Headers, body?: string) =>
    server.send(method, url + path, headers, body);
  const read = (file: string) => NodeFS.readFileSync(file, "utf8");
  const names = (folder = root) => NodeFS.readdirSync(folder).sort();
  const notes = NodePath.join(server.config.stateDir, "folder-uploads");
  /** Sends the first half and waits until the server has begun to write it. */
  const beginSave = Effect.fnUntraced(function* (
    path: string,
    { folder = NodePath.dirname(at(path)), to = url + path, headers = {} } = {},
  ) {
    const count = (found: ReadonlyArray<string>) => found.filter(isPartial).length;
    NodeFS.mkdirSync(folder, { recursive: true });
    const before = count(NodeFS.readdirSync(folder));
    const request = server.begin("PUT", to, { ...headers, "content-length": "8" });
    const answered = new Promise<number | undefined>((resolve, reject) =>
      request.on("response", (response) => resolve(response.statusCode)).on("error", reject),
    );
    // Ends an upload that a failed test left open: the server would wait for it.
    yield* Effect.addFinalizer(() => Effect.sync(() => request.destroy()));
    answered.catch(() => undefined);
    request.write("half");
    yield* Effect.promise(() => untilNames(folder, (found) => count(found) > before));
    return Effect.promise(() => {
      request.end(path.slice(0, 4));
      return answered;
    });
  });
  const files = { base, root, url, at, notes, read, names };
  return { ...server, ...files, sessionId, status, send, beginSave, server };
});
const setup = setupOn("linux");

/** Puts another function in the place of one that the server uses, until the test ends. */
const replaceFileCall = <Name extends "cp" | "open" | "rename">(
  name: Name,
  make: (original: (typeof fsPromises)[Name]) => (typeof fsPromises)[Name],
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = fsPromises[name];
      fsPromises[name] = make(original);
      NodeModule.syncBuiltinESMExports();
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        fsPromises[name] = original;
        NodeModule.syncBuiltinESMExports();
      }),
  );

const PLATFORMS = ["linux", "win32"] as const;
const LISTING = { depth: "1" };
const layerNode = Layer.merge(NodeServices.layer, NodeCrypto.layer);
const provided = <A, E>(
  effect: Effect.Effect<A, E, Layer.Success<typeof layerNode> | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(layerNode));

describe("the folder's limits", () => {
  it.effect("reach nothing outside by dots, separators or links", () =>
    provided(
      Effect.gen(function* () {
        const { base, at, url, send, status, read, names } = yield* setup;
        const secret = NodePath.join(base, "secret.txt");
        NodeFS.writeFileSync(secret, "secret");
        NodeFS.writeFileSync(at("a.txt"), "a");
        NodeFS.mkdirSync(NodePath.join(base, "open2"));
        NodeFS.symlinkSync(secret, at("file-link"));
        NodeFS.symlinkSync(base, at("folder-link"));
        NodeFS.symlinkSync(NodePath.join(base, "later.txt"), at("dangling"));
        NodeFS.symlinkSync(at("a.txt"), at("inner-link"));

        const listing = (yield* send("PROPFIND", "", LISTING)).body;
        expect([...listing.matchAll(/<D:href>([^<]*)</g)].map(([, href]) => href)).toEqual(
          ["", "a.txt", "inner-link", "sub/"].map((name) => url + name),
        );
        // Otherwise the file window shows the key as its title.
        expect(listing.match(/<D:displayname>.*?<\/D:displayname>/g)).toEqual([
          "<D:displayname>open</D:displayname>",
        ]);
        for (const path of [
          "../secret.txt",
          "sub/../../secret.txt",
          "%2e%2e/secret.txt",
          "..%2fsecret.txt",
          "%2fetc%2fpasswd",
          "file-link",
          "folder-link/secret.txt",
          "../open2",
        ]) {
          for (const method of ["GET", "PUT", "DELETE", "MKCOL", "PROPFIND"]) {
            expect([400, 403], `${method} ${path}`).toContain(
              yield* status(method, path, LISTING, method === "PUT" ? "x" : undefined),
            );
          }
          for (const method of ["MOVE", "COPY"]) {
            expect([400, 403], `${method} to ${path}`).toContain(
              yield* status(method, "a.txt", { destination: url + path }),
            );
            expect([400, 403], `${method} from ${path}`).toContain(
              yield* status(method, path, { destination: `${url}stolen` }),
            );
          }
        }
        expect(yield* status("PUT", "dangling", {}, "x")).toBe(403);
        expect(yield* status("MOVE", "a.txt", { destination: "/api/folder/x.y/b.txt" })).toBe(403);
        expect(read(secret)).toBe("secret");
        expect(names(base)).toEqual(["home", "open", "open2", "secret.txt"]);
        expect((yield* send("GET", "inner-link")).body).toBe("a");
        // Goes with its folder, and what it led to stays.
        NodeFS.symlinkSync(base, at("sub", "folder-link"));
        expect(yield* status("DELETE", "sub/")).toBe(204);
        expect(read(secret)).toBe("secret");
      }),
    ),
  );

  it.effect("keep the server's own files out when they are below the folder", () =>
    provided(
      Effect.gen(function* () {
        const { base, config, sessionId, addresses, server } = yield* setup;
        const url = yield* addresses.issue(sessionId, base);
        const below = (path: string) => url + NodePath.relative(base, path);
        const state = below(config.stateDir);
        const secrets = below(config.secretsDir);
        NodeFS.symlinkSync(config.dbPath, NodePath.join(base, "open", "db"));
        NodeFS.writeFileSync(NodePath.join(base, "open", "a.txt"), "a");

        for (const path of [
          below(config.dbPath),
          `${state}/other.SQLITE-wal`,
          `${secrets}/folder-address-signing-key.bin`,
          `${url}open/db`,
        ]) {
          expect((yield* server.send("GET", path)).status, path).toBe(403);
          expect((yield* server.send("PUT", path, {}, "x")).status, path).toBe(403);
          expect((yield* server.send("DELETE", path)).status, path).toBe(403);
          const to = { destination: path };
          expect((yield* server.send("MOVE", `${url}open/a.txt`, to)).status, path).toBe(403);
          const from = { destination: `${url}open/copy` };
          expect((yield* server.send("COPY", path, from)).status, path).toBe(403);
        }
        // Moved away or copied, they would be served from their new place.
        for (const path of [`${url}home`, state, secrets]) {
          for (const method of ["DELETE", "MOVE", "COPY"]) {
            const headers = { destination: `${url}open/taken` };
            expect((yield* server.send(method, path, headers)).status, method).toBe(403);
          }
        }
        const listing = yield* server.send("PROPFIND", state, LISTING);
        expect(listing.body).not.toMatch(/sqlite|secrets/i);
        const refused = yield* Effect.flip(addresses.issue(sessionId, config.secretsDir));
        expect(refused._tag).toBe("FilesystemFolderAddressError");
        expect(NodeFS.existsSync(config.dbPath)).toBe(true);
      }),
    ),
  );

  it.effect("keep the opened folder itself, and follow it nowhere once it is a link", () =>
    provided(
      Effect.gen(function* () {
        const { base, root, url, status } = yield* setup;
        expect(yield* status("DELETE", "")).toBe(403);
        expect(yield* status("MOVE", "", { destination: `${url}sub/x` })).toBe(403);
        expect(yield* status("COPY", "sub", { destination: url })).toBe(403);
        NodeFS.renameSync(root, NodePath.join(base, "moved"));
        NodeFS.symlinkSync(NodePath.join(base, "home"), root);
        expect(yield* status("PROPFIND", "", LISTING)).toBe(404);
      }),
    ),
  );
});

describe("the address", () => {
  it.effect("is one per sign-in and folder, survives a restart, and ends with the sign-in", () =>
    provided(
      Effect.gen(function* () {
        const { home, root } = yield* makeHome;
        const [url, sessionId] = yield* Effect.scoped(
          Effect.gen(function* () {
            const { addresses, signIn } = yield* startServer(home);
            const first = yield* signIn();
            const issued = yield* addresses.issue(first, root);
            expect(yield* addresses.issue(first, `${root}/sub/..`)).toBe(issued);
            expect(yield* addresses.issue(first, `${root}/sub`)).not.toBe(issued);
            expect(yield* addresses.issue(yield* signIn(), root)).not.toBe(issued);
            return [issued, first] as const;
          }),
        );
        const { sessions, addresses, signIn, send, recorded } = yield* startServer(home);
        expect((yield* send("PROPFIND", url, LISTING)).status).toBe(207);
        const [payload, signature] = url.split("/")[3]!.split(".") as [string, string];
        const forged = Buffer.from(
          Buffer.from(payload, "base64url").toString().replace(root, "/"),
        ).toString("base64url");
        expect(
          (yield* send("PROPFIND", `/api/folder/${forged}.${signature}/`, LISTING)).status,
        ).toBe(404);

        const reader = yield* signIn([AuthOrchestrationReadScope]);
        const powerless = yield* addresses.issue(reader, root);
        expect((yield* send("GET", `${powerless}a.txt`)).status).toBe(403);

        // The last two match no route, or fail with the address in a header.
        yield* send("GET", `${url}%zz`);
        yield* send("COPY", `${url}none`, { destination: `${url}\u007f` }).pipe(Effect.ignoreCause);
        yield* sessions.revoke(sessionId);
        for (const method of [
          "OPTIONS",
          "PROPFIND",
          "GET",
          "HEAD",
          "PUT",
          "MKCOL",
          "DELETE",
          "MOVE",
        ]) {
          expect((yield* send(method, `${url}a.txt`)).status, method).toBe(403);
        }
        const everything = NodeUtil.inspect(recorded, { depth: 12, maxStringLength: null });
        expect(everything).not.toContain(payload);
      }),
    ),
  );

  it.effect("works over a direct connection only, and never for a web page", () =>
    provided(
      Effect.gen(function* () {
        const { status, send, at } = yield* setup;
        NodeFS.writeFileSync(at("page.html"), "<script>1</script>");
        expect(yield* status("GET", "page.html", { "cf-ray": "1" })).toBe(403);
        expect(yield* status("GET", "page.html", { "x-forwarded-for": "8.8.8.8" })).toBe(403);
        const { headers } = yield* send("GET", "page.html", { "accept-encoding": "gzip" });
        expect(headers).toMatchObject({
          "content-type": "application/octet-stream",
          "content-disposition": 'attachment; filename="page.html"',
          "content-security-policy": "default-src 'none'; sandbox",
          "x-content-type-options": "nosniff",
        });
        // So a browser lets no page of another site read or change anything here.
        const page = { origin: "https://example.com", "access-control-request-method": "PUT" };
        for (const method of ["GET", "OPTIONS"]) {
          const answer = yield* send(method, "page.html", page);
          expect(answer.headers["access-control-allow-origin"], method).toBeUndefined();
        }
        // Linux's file window takes the folder for WebDAV by this header.
        expect((yield* send("OPTIONS", "")).headers.dav).toBe("1");
      }),
    ),
  );
});

describe("saving", () => {
  it.effect("replaces a file whole, with its mode, and only when it is the expected one", () =>
    provided(
      Effect.gen(function* () {
        const { status, send, at, read, names } = yield* setup;
        NodeFS.writeFileSync(at("a.txt"), "old", { mode: 0o640 });
        NodeFS.chmodSync(at("a.txt"), 0o640);
        const { headers } = yield* send("GET", "a.txt");
        const etag = headers.etag!;
        expect(yield* status("PUT", "a.txt", { "if-match": '"other"' }, "no")).toBe(412);
        expect(yield* status("PUT", "a.txt", { "if-none-match": "*" }, "no")).toBe(412);
        expect(yield* status("PUT", "a.txt", { "content-range": "bytes 1-2/3" }, "no")).toBe(400);
        expect(yield* status("PUT", "none/a.txt", {}, "no")).toBe(409);
        expect(yield* status("PUT", "sub", {}, "no")).toBe(409);
        expect(read(at("a.txt"))).toBe("old");
        expect(yield* status("PUT", "a.txt", { "if-match": etag }, "new")).toBe(204);
        expect(yield* status("PUT", "a.txt", { "if-match": etag }, "late")).toBe(412);
        expect(read(at("a.txt"))).toBe("new");
        expect(NodeFS.statSync(at("a.txt")).mode & 0o777).toBe(0o640);
        expect(yield* status("PUT", "b%20%25.txt", { "if-none-match": "*" }, "b")).toBe(201);
        NodeFS.chmodSync(at("a.txt"), 0o440);
        expect(yield* status("PUT", "a.txt", {}, "no")).toBe(403);
        expect(names()).toEqual(["a.txt", "b %.txt", "sub"]);
        const part = yield* send("GET", "a.txt", { range: "bytes=1-" });
        expect([part.status, part.body, part.headers["content-range"]]).toEqual([
          206,
          "ew",
          "bytes 1-2/3",
        ]);
        const stale = yield* send("GET", "a.txt", { range: "bytes=1-", "if-range": etag });
        expect([stale.status, stale.body]).toEqual([200, "new"]);
      }),
    ),
  );

  it.effect.each(["cut off", "signed out"] as const)(
    "keeps the old file and leaves no part when an upload is %s",
    (end) =>
      provided(
        Effect.gen(function* () {
          const { begin, sessions, sessionId, config, root, url, at, read, names } = yield* setup;
          NodeFS.writeFileSync(at("a.txt"), "old");
          const request = begin("PUT", `${url}a.txt`, { "content-length": "100" });
          const closed = new Promise((resolve) => request.on("close", resolve));
          request.on("error", () => undefined).write("half");
          yield* Effect.promise(() => untilNames(root, (found) => found.some(isPartial)));
          if (end === "cut off") request.destroy();
          else yield* sessions.revoke(sessionId);
          yield* Effect.promise(() => closed);
          const notes = NodePath.join(config.stateDir, "folder-uploads");
          yield* Effect.promise(() => untilNames(notes, (found) => found.length === 0));
          expect(read(at("a.txt"))).toBe("old");
          expect(names()).toEqual(["a.txt", "sub"]);
        }),
      ),
  );

  it.effect("keeps what somebody changed there during an upload, the mode included", () =>
    provided(
      Effect.gen(function* () {
        const { beginSave, at, read, names } = yield* setup;
        NodeFS.writeFileSync(at("a.txt"), "old", { mode: 0o644 });
        const overText = yield* beginSave("a.txt");
        NodeFS.writeFileSync(at("a.txt"), "saved there");
        expect(yield* overText).toBe(412);
        const overMode = yield* beginSave("a.txt");
        NodeFS.chmodSync(at("a.txt"), 0o755);
        expect(yield* overMode).toBe(412);
        expect(read(at("a.txt"))).toBe("saved there");
        expect(NodeFS.statSync(at("a.txt")).mode & 0o777).toBe(0o755);
        const overOther = yield* beginSave("a.txt");
        NodeFS.renameSync(at("a.txt"), at("b.txt"));
        NodeFS.writeFileSync(at("a.txt"), "another file");
        expect(yield* overOther).toBe(412);
        expect([read(at("a.txt")), read(at("b.txt"))]).toEqual(["another file", "saved there"]);
        expect(names()).toEqual(["a.txt", "b.txt", "sub"]);
      }),
    ),
  );

  it.effect("tells versions apart by more than length and modification time", () =>
    provided(
      Effect.gen(function* () {
        const { status, send, at, read } = yield* setup;
        const save = (text: string) => {
          NodeFS.writeFileSync(at("a.txt"), text);
          NodeFS.utimesSync(at("a.txt"), 1_700_000_000, 1_700_000_000);
        };
        save("one");
        const etag = (yield* send("GET", "a.txt")).headers.etag!;
        save("two");
        expect(yield* status("PUT", "a.txt", { "if-match": etag }, "old")).toBe(412);
        const since = (seconds: number) => ({
          "if-unmodified-since": DateTime.toDateUtc(
            DateTime.makeUnsafe(seconds * 1000),
          ).toUTCString(),
        });
        expect(yield* status("PUT", "a.txt", since(1_699_999_999), "old")).toBe(412);
        expect(yield* status("DELETE", "a.txt", since(1_699_999_999))).toBe(412);
        expect(read(at("a.txt"))).toBe("two");
        const both = { "if-match": (yield* send("GET", "a.txt")).headers.etag!, ...since(1) };
        expect(yield* status("PUT", "a.txt", both, "three")).toBe(204);
        save("four");
        expect(yield* status("PUT", "a.txt", since(1_700_000_000), "five")).toBe(204);
      }),
    ),
  );

  it.effect("lets only one of two saves of the same version win, through whatever folder", () =>
    provided(
      Effect.gen(function* () {
        const { server, sessionId, beginSave, at, send, read } = yield* setup;
        NodeFS.writeFileSync(at("sub", "a.txt"), "old");
        const inner = yield* server.addresses.issue(sessionId, at("sub"));
        const headers = { "if-match": (yield* send("GET", "sub/a.txt")).headers.etag! };
        const finishFirst = yield* beginSave("sub/a.txt", { headers });
        const finishSecond = yield* beginSave("a.txt", {
          headers,
          folder: at("sub"),
          to: `${inner}a.txt`,
        });
        const paused = Promise.withResolvers<void>();
        const goOn = Promise.withResolvers<void>();
        yield* replaceFileCall("rename", (rename) => async (from, to) => {
          paused.resolve();
          await goOn.promise;
          await rename(from, to);
        });
        const first = yield* Effect.forkChild(finishFirst);
        yield* Effect.promise(() => paused.promise);
        const second = yield* Effect.forkChild(finishSecond);
        // Enough requests for the second save to get to its own rename, if nothing holds it.
        for (const _ of Array(10)) yield* send("PROPFIND", "sub", LISTING);
        goOn.resolve();
        expect([yield* Fiber.join(first), yield* Fiber.join(second)]).toEqual([204, 412]);
        expect(read(at("sub", "a.txt"))).toBe("halfsub/");
      }),
    ),
  );

  it.effect.each(PLATFORMS)("holds a folder on %s until an upload into it is done", (platform) =>
    provided(
      Effect.gen(function* () {
        const { beginSave, status, url, at, notes, names } = yield* setupOn(platform);
        NodeFS.writeFileSync(at("sub", "a.txt"), "old");
        const finish = yield* beginSave("sub/a.txt");
        const to = { destination: `${url}moved` };
        expect(yield* status("MOVE", "sub", to)).toBe(423);
        expect(yield* status("DELETE", "sub")).toBe(423);
        expect(yield* finish).toBe(204);
        expect(yield* status("MOVE", "sub", to)).toBe(201);
        expect([names(at("moved")), names(notes)]).toEqual([["a.txt"], []]);
      }),
    ),
  );

  it.effect.each(PLATFORMS)("lets a download on %s end with the text it began with", (platform) =>
    provided(
      Effect.gen(function* () {
        const { begin, status, send, url, at } = yield* setupOn(platform);
        // More than the connection holds, so that most of it is read after the save.
        const size = 32 * 1024 * 1024;
        NodeFS.writeFileSync(at("a.txt"), Buffer.alloc(size, "a"));
        const answer = yield* Effect.promise(
          () =>
            new Promise<NodeHttp.IncomingMessage>((resolve, reject) =>
              begin("GET", `${url}a.txt`).on("response", resolve).on("error", reject).end(),
            ),
        );
        expect(yield* status("PUT", "a.txt", {}, "b".repeat(size))).toBe(204);
        const old = yield* Effect.promise(() => NodeStreamConsumers.buffer(answer));
        expect(old.equals(Buffer.alloc(size, "a"))).toBe(true);
        expect((yield* send("GET", "a.txt")).body === "b".repeat(size)).toBe(true);
      }),
    ),
  );

  it.effect("keeps the old file whole when Windows does not let it be replaced", () =>
    provided(
      Effect.gen(function* () {
        const { status, url, at, notes, read, names } = yield* setupOn("win32");
        NodeFS.writeFileSync(at("a.txt"), "old");
        NodeFS.writeFileSync(at("b.txt"), "b");
        let code = "";
        yield* replaceFileCall(
          "rename",
          () => () => Promise.reject(Object.assign(new Error("held"), { code })),
        );
        for (code of ["EPERM", "EBUSY", "EACCES"]) {
          expect(yield* status("PUT", "a.txt", {}, "new"), code).toBe(423);
          expect(yield* status("COPY", "b.txt", { destination: `${url}a.txt` }), code).toBe(423);
        }
        expect(read(at("a.txt"))).toBe("old");
        expect([names(), names(notes)]).toEqual([["a.txt", "b.txt", "sub"], []]);
      }),
    ),
  );

  it.effect("gives a new text the owner of the old one, where the system lets it", () =>
    provided(
      Effect.gen(function* () {
        const { status, at } = yield* setup;
        NodeFS.writeFileSync(at("a.txt"), "old");
        const { uid, gid } = NodeFS.statSync(at("a.txt"));
        const owners: number[][] = [];
        yield* replaceFileCall("open", (open) => async (...args) => {
          const handle = await open(...args);
          handle.chown = async (...owner) => {
            owners.push(owner);
            throw new Error("only root may");
          };
          return handle;
        });
        expect(yield* status("PUT", "a.txt", {}, "new")).toBe(204);
        expect(owners).toEqual([[uid, gid]]);
      }),
    ),
  );

  it.effect.each(PLATFORMS)("removes on %s the parts a crash left, and no other file", (platform) =>
    provided(
      Effect.gen(function* () {
        const { home, root } = yield* makeHome;
        const { config } = yield* Effect.scoped(startServer(home, platform));
        const notes = NodePath.join(config.stateDir, "folder-uploads");
        const id = "0b0e1d7c-93f5-4b0a-8c6e-1f2a3b4c5d6e";
        const other = id.replace("0b", "1b");
        NodeFS.mkdirSync(notes, { recursive: true });
        for (const name of [`.${id}.t3-part`, `.${other}.t3-part`, "mine.txt"])
          NodeFS.writeFileSync(NodePath.join(root, name), "x");
        NodeFS.writeFileSync(NodePath.join(notes, id), NodePath.join(root, `.${id}.t3-part`));
        NodeFS.writeFileSync(NodePath.join(notes, other), NodePath.join(root, "mine.txt"));
        yield* startServer(home, platform);
        yield* Effect.promise(() => untilNames(notes, (names) => !names.includes(id)));
        expect(NodeFS.readdirSync(root).sort()).toEqual([`.${other}.t3-part`, "mine.txt", "sub"]);
        expect(NodeFS.readFileSync(NodePath.join(root, "mine.txt"), "utf8")).toBe("x");
      }),
    ),
  );
});

describe("moving and copying", () => {
  it.effect("never deletes by going onto itself, into itself, or over a folder", () =>
    provided(
      Effect.gen(function* () {
        const { status, url, at, read, names } = yield* setup;
        NodeFS.writeFileSync(at("a.txt"), "a");
        NodeFS.writeFileSync(at("b.txt"), "b");
        NodeFS.writeFileSync(at("sub", "in.txt"), "in");
        NodeFS.symlinkSync(at("a.txt"), at("link"));
        const to = (name: string, more?: Headers) => ({
          destination: `http://host${url}${name}`,
          ...more,
        });
        for (const method of ["MOVE", "COPY"]) {
          expect(yield* status(method, "a.txt", to("a.txt"))).toBe(403);
          expect(yield* status(method, "link", to("a.txt"))).toBe(403);
          expect(yield* status(method, "a.txt", to("link"))).toBe(403);
          expect(yield* status(method, "sub", to("sub/deeper"))).toBe(403);
          expect(yield* status(method, "a.txt", to("sub"))).toBe(409);
          expect(yield* status(method, "sub", to("a.txt"))).toBe(409);
          expect(yield* status(method, "a.txt", to("b.txt", { overwrite: "F" }))).toBe(412);
          expect(yield* status(method, "a.txt", to("none/b.txt"))).toBe(409);
          expect(yield* status(method, "a.txt", to("b.txt", { "if-match": '"x"' }))).toBe(412);
        }
        expect(names()).toEqual(["a.txt", "b.txt", "link", "sub"]);
        expect([read(at("a.txt")), read(at("b.txt"))]).toEqual(["a", "b"]);

        expect(yield* status("COPY", "sub", to("copy", { depth: "0" }))).toBe(403);
        expect(yield* status("COPY", "sub", to("copy"))).toBe(201);
        expect(read(at("copy", "in.txt"))).toBe("in");
        expect(yield* status("COPY", "a.txt", to("b.txt"))).toBe(204);
        expect(read(at("b.txt"))).toBe("a");
        expect(yield* status("MOVE", "sub", to("moved"))).toBe(201);
        expect(yield* status("MOVE", "b.txt", to("moved/in.txt"))).toBe(204);
        expect(read(at("moved", "in.txt"))).toBe("a");
        expect(yield* status("MKCOL", "new")).toBe(201);
        expect(yield* status("MKCOL", "new")).toBe(405);
        expect(names()).toEqual(["a.txt", "copy", "link", "moved", "new"]);
      }),
    ),
  );

  it.effect("keeps a file that somebody changed while a copy for its place was made", () =>
    provided(
      Effect.gen(function* () {
        const { status, url, at, read, names } = yield* setup;
        NodeFS.writeFileSync(at("a.txt"), "a");
        NodeFS.writeFileSync(at("b.txt"), "b");
        yield* replaceFileCall("cp", (cp) => async (...args) => {
          await cp(...args);
          NodeFS.writeFileSync(at("b.txt"), "saved there");
        });
        expect(yield* status("COPY", "a.txt", { destination: `${url}b.txt` })).toBe(412);
        expect(read(at("b.txt"))).toBe("saved there");
        expect(names()).toEqual(["a.txt", "b.txt", "sub"]);
      }),
    ),
  );

  it("says so when another program on Windows holds the file", () => {
    const held = Object.assign(new Error("no"), { code: "EPERM" });
    expect(FolderWebDav.refusalOfFileError(held, "win32")).toMatchObject({
      status: 423,
      reason: "The file is protected, or open in another program there",
    });
  });
});
