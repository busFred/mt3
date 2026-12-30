import * as NodeNet from "node:net";

import type {
  DesktopRemoteFileManager,
  DesktopRemoteFolderInput,
  DesktopRemoteFolderResult,
} from "@t3tools/contracts/ipc";
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import { parseSshConfigOutput, runSshCommand } from "@t3tools/ssh/command";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const PORT_TIMEOUT_MS = 3_000;
// With another way at hand nobody should wait: T3 Code just answered on the same computer.
const PORT_TIMEOUT_WITH_WEB_ADDRESS_MS = 1_000;
const SSH_CONFIG_TIMEOUT_MS = 5_000;

// Another machine names the host, the user and the path, so each has a list of what may be in it.
const HOST = /^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u;
const USERNAME = /^[\p{L}\p{N}_][\p{L}\p{N} ._@+\\$-]*$/u;
const WINDOWS_FOLDER = /^[A-Za-z]:[\\/]/;
const CONTROL_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const DESKTOP_ENTRY = /^[A-Za-z0-9_][A-Za-z0-9._+-]*\.desktop$/;

// What `filesystem.createFolderAddress` answers, and nothing else of that server.
const WEB_FOLDER_PATH = /^\/api\/folder\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/;

const isPort = (port: number) => Number.isInteger(port) && port > 0 && port < 65_536;

/**
 * The address of a folder on another machine, or of the folder a file is in. Null for anything a
 * file manager or `ssh` could read as something else. The final slash matters: without it WinSCP
 * downloads the folder.
 */
export function sftpFolderUrl(input: {
  readonly host: string;
  readonly username?: string | null | undefined;
  readonly port?: number | null | undefined;
  readonly path: string;
  readonly isFile?: boolean | undefined;
}): string | null {
  const { host, username = null, port = null, path } = input;
  const isIpv6 = NodeNet.isIPv6(host) && !host.includes("%");
  if (!isIpv6 && !HOST.test(host)) return null;
  if (username !== null && !USERNAME.test(username)) return null;
  if (port !== null && !isPort(port)) return null;
  const isWindows = WINDOWS_FOLDER.test(path);
  if (CONTROL_CHARACTER.test(path) || (!isWindows && !path.startsWith("/"))) return null;
  const segments = (isWindows ? path.replaceAll("\\", "/") : path).split("/").filter(Boolean);
  if (segments.includes("..")) return null;
  if (input.isFile) segments.pop();
  const encoded = segments.map((segment, index) =>
    isWindows && index === 0 ? segment : encodeURIComponent(segment),
  );
  const user = username === null ? "" : `${encodeURIComponent(username)}@`;
  const place = `${isIpv6 ? `[${host}]` : host}${port === null ? "" : `:${port}`}`;
  return `sftp://${user}${place}/${encoded.map((segment) => `${segment}/`).join("")}`;
}

/**
 * The same address with the scheme the file manager knows WebDAV by. Null for anything but a folder
 * that T3 Code hands out: the page gives it, and another machine had a hand in it.
 */
export function webFolderUrl(address: string, scheme: "dav" | "webdav" | "http"): string | null {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  const { hostname, port, pathname, username, password, search, hash } = url;
  const isIpv6 = NodeNet.isIPv6(hostname.replace(/^\[|\]$/g, ""));
  if (!isIpv6 && !HOST.test(hostname)) return null;
  if (username || password || search || hash || !WEB_FOLDER_PATH.test(pathname)) return null;
  const place = `${hostname}${port === "" ? "" : `:${port}`}${pathname}`;
  return `${scheme}${url.protocol === "https:" ? "s" : ""}://${place}`;
}

/** Whether something listens there. Asked once, when the user opens a folder. */
export const SshPortCheck = Context.Reference<
  (host: string, port: number, timeoutMs: number) => Effect.Effect<boolean>
>("@t3tools/desktop/shell/RemoteFolder/SshPortCheck", {
  defaultValue: () => (host, port, timeoutMs) =>
    Effect.callback<boolean>((resume) => {
      const socket = NodeNet.createConnection({ host, port, timeout: timeoutMs });
      const settle = (answers: boolean) => {
        socket.destroy();
        resume(Effect.succeed(answers));
      };
      socket.once("connect", () => settle(true));
      socket.once("error", () => settle(false));
      socket.once("timeout", () => settle(false));
      return Effect.sync(() => socket.destroy());
    }).pipe(
      // The socket's own timeout does not count while a name is looked up.
      Effect.timeoutOrElse({
        duration: timeoutMs + 1_000,
        orElse: () => Effect.succeed(false),
      }),
    ),
});

export const readOutput = Effect.fn("RemoteFolder.readOutput")(
  function* (command: string, args: ReadonlyArray<string>, env: NodeJS.ProcessEnv) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        env,
        extendEnv: false,
        stdin: "ignore",
        stderr: "ignore",
      }),
    );
    const [stdout, exitCode] = yield* Effect.all(
      [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
      { concurrency: "unbounded" },
    );
    return exitCode === 0 ? stdout : "";
  },
  Effect.scoped,
  Effect.timeout("2 seconds"),
  Effect.catchCause(() => Effect.succeed("")),
);

/** The program that opens the address, or why there is none. */
type FileManager =
  | {
      readonly state: "ready";
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      /** What it calls WebDAV. Older KDE versions know only their own name for it. */
      readonly webScheme: "dav" | "webdav" | "http";
    }
  | { readonly state: Exclude<DesktopRemoteFileManager, "ready"> };

// The environment as the user's own programs expect it, not as the AppImage or Electron's Node do.
export const launchEnvironment = Effect.map(HostProcess.Environment, (environment) => {
  // Chromium browsers take their own identity from the desktop entry Electron names here.
  const { ELECTRON_RUN_AS_NODE: _runAsNode, CHROME_DESKTOP: _ownEntry, ...env } = environment;
  return stripAppImageRuntimeEnv(env);
});

const findLinuxFileManager = Effect.fn("RemoteFolder.findLinuxFileManager")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const env = yield* launchEnvironment;
  const none: FileManager = { state: "none" };
  if (!env.DISPLAY?.trim() && !env.WAYLAND_DISPLAY?.trim()) return none;
  if (env.XDG_CURRENT_DESKTOP?.split(":").includes("KDE")) {
    for (const name of ["kde-open", "kde-open5"]) {
      const command = yield* resolveCommandPath(name, { env });
      if (command !== null) {
        return { state: "ready", command, args: [], webScheme: "webdav" } satisfies FileManager;
      }
    }
  }
  const gtkLaunch = yield* resolveCommandPath("gtk-launch", { env });
  const xdgMime = yield* resolveCommandPath("xdg-mime", { env });
  if (gtkLaunch === null || xdgMime === null) return none;
  const entry = (yield* readOutput(xdgMime, ["query", "default", "inode/directory"], env)).trim();
  if (!DESKTOP_ENTRY.test(entry)) return none;
  // KDE's own file manager brings SFTP along; the others leave it to GVfs, a package of its own.
  const isKde = entry.startsWith("org.kde.");
  if (!isKde) {
    const folders = [...(env.XDG_DATA_DIRS ?? "").split(":"), "/usr/local/share", "/usr/share"];
    const mounts = folders.filter(Boolean).map((folder) => `${folder}/gvfs/mounts/sftp.mount`);
    const found = yield* Effect.forEach(mounts, (mount) =>
      fs.exists(mount).pipe(Effect.orElseSucceed(() => false)),
    );
    if (!found.includes(true)) return { state: "needs-gvfs" } satisfies FileManager;
  }
  return {
    state: "ready",
    command: gtkLaunch,
    args: [entry],
    webScheme: isKde ? "webdav" : "dav",
  } satisfies FileManager;
});

const findWinScp = Effect.fn("RemoteFolder.findWinScp")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* launchEnvironment;
  const isThere = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  const roots = [
    env["ProgramFiles(x86)"],
    env.ProgramFiles,
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs"),
  ];
  for (const root of roots) {
    const file = root && path.join(root, "WinSCP", "WinSCP.exe");
    if (file && (yield* isThere(file))) return file;
  }
  const onPath = yield* resolveCommandPath("WinSCP.exe", { env });
  if (onPath !== null) return onPath;
  // Installed elsewhere, it still registers its own link type with its place.
  for (const hive of ["HKCU", "HKLM"]) {
    const key = `${hive}\\Software\\Classes\\winscp-sftp\\shell\\open\\command`;
    const output = yield* readOutput(
      windowsSystem32Path(env, "reg.exe"),
      ["query", key, "/ve"],
      env,
    );
    const file = /"([A-Za-z]:\\[^"\r\n]*\\WinSCP\.exe)"/i.exec(output)?.[1];
    if (file !== undefined && (yield* isThere(file))) return file;
  }
  return null;
});

const findFileManager = Effect.fn("RemoteFolder.findFileManager")(function* () {
  switch (yield* HostProcess.Platform) {
    case "linux":
      return yield* findLinuxFileManager();
    case "win32": {
      const command = yield* findWinScp();
      return (
        command === null
          ? { state: "needs-winscp" }
          : { state: "ready", command, args: [], webScheme: "http" }
      ) satisfies FileManager;
    }
    default:
      return { state: "none" } satisfies FileManager;
  }
});

export const probeRemoteFileManager = Effect.map(findFileManager(), ({ state }) => state);

// Where `ssh` itself would connect: an alias can name another host, user or port.
const readSshPlace = Effect.fn("RemoteFolder.readSshPlace")(function* (
  input: DesktopRemoteFolderInput & { readonly host: string },
) {
  const target = {
    alias: input.host,
    hostname: input.host,
    username: input.username ?? null,
    port: input.port ?? null,
  };
  const output = yield* runSshCommand(target, {
    preHostArgs: ["-G"],
    timeoutMs: SSH_CONFIG_TIMEOUT_MS,
  }).pipe(
    Effect.map(({ stdout }) => stdout),
    Effect.orElseSucceed(() => ""),
  );
  const values = parseSshConfigOutput(output);
  const port = Number(values.get("port"));
  const goesThrough = (key: string) => (values.get(key) ?? "none") !== "none";
  return {
    host: values.get("hostname") ?? input.host,
    username: input.username ?? values.get("user"),
    port: input.port ?? (isPort(port) ? port : 22),
    viaOtherHost: goesThrough("proxyjump") || goesThrough("proxycommand"),
  };
});

export const launch = Effect.fn("RemoteFolder.launch")(
  function* (command: string, args: ReadonlyArray<string>, waits: boolean) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(command, args, {
        env: yield* launchEnvironment,
        extendEnv: false,
        detached: true,
        shell: false,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    // Outlives this scope, and the app.
    const _reref = yield* handle.unref;
    if (!waits) return true;
    // Linux's launchers end at once and say whether they started the file manager.
    return yield* handle.exitCode.pipe(
      Effect.map((exitCode) => exitCode === 0),
      Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(true) }),
    );
  },
  Effect.scoped,
  Effect.catchCause(() => Effect.succeed(false)),
);

/** The folder's address over SFTP, or why it cannot be opened that way. */
const findSftpAddress = Effect.fn("RemoteFolder.findSftpAddress")(function* (
  input: DesktopRemoteFolderInput & { readonly host: string },
) {
  const url = sftpFolderUrl(input);
  if (url === null) return { refused: "refused" } as const;
  const isLinux = (yield* HostProcess.Platform) === "linux";
  const place = yield* readSshPlace(input);
  // Linux's file managers run `ssh`, which takes the way over another host. WinSCP cannot.
  if (!(isLinux && place.viaOtherHost)) {
    const answers = yield* SshPortCheck;
    const timeoutMs =
      input.webAddress === undefined ? PORT_TIMEOUT_MS : PORT_TIMEOUT_WITH_WEB_ADDRESS_MS;
    if (!(yield* answers(place.host, place.port, timeoutMs)))
      return { refused: "no-answer" } as const;
  }
  // `ssh` reads the alias again by itself; WinSCP does not know this computer's aliases.
  const { path, isFile } = input;
  const address = isLinux ? url : sftpFolderUrl({ ...place, path, isFile });
  return address === null ? ({ refused: "refused" } as const) : { address };
});

/** Opens a folder of another machine in a file window here: over SFTP, or else from T3 Code there. */
export const openRemoteFolder = Effect.fn("RemoteFolder.open")(function* (
  input: DesktopRemoteFolderInput,
): Effect.fn.Return<
  DesktopRemoteFolderResult,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> {
  const { host, webAddress } = input;
  const fileManager = yield* findFileManager();
  if (fileManager.state !== "ready") return fileManager.state;
  const sftp =
    host === undefined
      ? ({ refused: "no-answer" } as const)
      : yield* findSftpAddress({ ...input, host });
  let address = sftp.address ?? null;
  if (address === null) {
    if (webAddress === undefined) return sftp.refused ?? "refused";
    address = webFolderUrl(webAddress, fileManager.webScheme);
    if (address === null) return "refused";
  }
  const isLinux = (yield* HostProcess.Platform) === "linux";
  const started = yield* launch(fileManager.command, [...fileManager.args, address], isLinux);
  return started ? "opened" : "failed";
});
