import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { vi } from "vite-plus/test";

import { openRemoteFolder, sftpFolderUrl, SshPortCheck, webFolderUrl } from "./RemoteFolder.ts";

describe("sftpFolderUrl", () => {
  it.each([
    [{ host: "laptop", path: "/home/me/app" }, "sftp://laptop/home/me/app/"],
    [
      { host: "laptop.tail.ts.net", username: "me", port: 2222, path: "/home/me/app/" },
      "sftp://me@laptop.tail.ts.net:2222/home/me/app/",
    ],
    [{ host: "fd7a::1", username: "me", path: "/" }, "sftp://me@[fd7a::1]/"],
    [
      { host: "laptop", username: "Me Too", path: "C:\\Users\\Me Too\\app" },
      "sftp://Me%20Too@laptop/C:/Users/Me%20Too/app/",
    ],
    [{ host: "laptop", path: "/home/me/app/a.ts", isFile: true }, "sftp://laptop/home/me/app/"],
    // Everything a shell, a URL or WinSCP's own settings after ";" could take apart is encoded.
    [
      { host: "laptop", path: `/a b/%2e/"x"/;x-proxymethod=5/#?+@$(id)` },
      "sftp://laptop/a%20b/%252e/%22x%22/%3Bx-proxymethod%3D5/%23%3F%2B%40%24(id)/",
    ],
  ])("builds %o", (input, url) => {
    assert.strictEqual(sftpFolderUrl(input), url);
  });

  it.each([
    { host: "-oProxyCommand=id", path: "/" },
    { host: "lap top", path: "/" },
    { host: "me@laptop", path: "/" },
    { host: "laptop/../other", path: "/" },
    { host: 'laptop"', path: "/" },
    { host: "fe80::1%eth0", path: "/" },
    { host: "", path: "/" },
    { host: "laptop", username: "-l", path: "/" },
    { host: "laptop", username: "me;fingerprint=x", path: "/" },
    { host: "laptop", username: "me:secret", path: "/" },
    { host: "laptop", username: "me\n", path: "/" },
    { host: "laptop", port: 0, path: "/" },
    { host: "laptop", port: 22.5, path: "/" },
    { host: "laptop", path: "home/me" },
    { host: "laptop", path: "-home" },
    { host: "laptop", path: "\\\\server\\share" },
    { host: "laptop", path: "/home/me\n/app" },
    { host: "laptop", path: "/home/me/../other" },
  ])("refuses %o", (input) => {
    assert.isNull(sftpFolderUrl(input));
  });
});

describe("webFolderUrl", () => {
  it.each([
    [
      "http://100.64.0.7:3773/api/folder/ab-_9.Xy/",
      "dav",
      "dav://100.64.0.7:3773/api/folder/ab-_9.Xy/",
    ],
    [
      "https://box.tail.ts.net/api/folder/a.b/",
      "webdav",
      "webdavs://box.tail.ts.net/api/folder/a.b/",
    ],
    ["http://[fd7a::1]:3773/api/folder/a.b/", "http", "http://[fd7a::1]:3773/api/folder/a.b/"],
  ] as const)("gives %s as %s", (address, scheme, url) => {
    assert.strictEqual(webFolderUrl(address, scheme), url);
  });

  it.each([
    "file:///api/folder/a.b/",
    "http://me:secret@box/api/folder/a.b/",
    "http://-oProxyCommand=id/api/folder/a.b/",
    "http://box/api/folder/a.b",
    "http://box/api/folder/a.b/../../",
    "http://box/api/folder/a.b/;x-proxymethod=5/",
    "http://box/api/folder/a.b/?x",
    "http://box/api/folder/a.b/#x",
    "http://box/other/a.b/",
    "-a",
  ])("refuses %s", (address) => {
    assert.isNull(webFolderUrl(address, "dav"));
  });
});

/** A computer whose programs write down their arguments, one per line. */
const withPrograms = Effect.fn("withPrograms")(function* (platform: "linux" | "win32") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-remote-folder-" });
  const log = path.join(home, "log");
  const program = Effect.fnUntraced(function* (file: string, body: string) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, `#!/bin/sh\n${body}\n`);
    yield* fs.chmod(file, 0o755);
  });
  const bin = path.join(home, "bin");
  const record = `: > '${home}/started'; printf '%s\\n' "$@" > '${log}'`;
  const sshConfig = "printf 'hostname 100.64.0.7\\nuser me\\nport 2222\\n'";
  if (platform === "linux") {
    yield* program(path.join(bin, "ssh"), sshConfig);
    yield* program(path.join(bin, "xdg-mime"), "echo nemo.desktop");
    yield* program(path.join(bin, "gtk-launch"), record);
    yield* program(path.join(home, "share/gvfs/mounts/sftp.mount"), "");
  } else {
    yield* program(path.join(bin, "ssh.exe"), sshConfig);
    yield* program(path.join(home, "Programs/WinSCP/WinSCP.exe"), record);
    // Nothing waits for WinSCP, which keeps running. Reading a pipe waits for its first line.
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    yield* spawner.exitCode(ChildProcess.make("mkfifo", [log]));
  }
  // `ssh` runs in the process's own environment.
  yield* Effect.acquireRelease(
    Effect.sync(() => vi.stubEnv("PATH", `${bin}:/usr/bin:/bin`)),
    () => Effect.sync(() => vi.unstubAllEnvs()),
  );
  const asked: string[] = [];
  const open = (answers: boolean, folder: string, webAddress?: string) =>
    openRemoteFolder({
      host: "work",
      path: folder,
      isFile: false,
      ...(webAddress === undefined ? {} : { webAddress }),
    }).pipe(
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Environment, {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: home,
        DISPLAY: ":none",
        XDG_DATA_DIRS: path.join(home, "share"),
        ProgramFiles: path.join(home, "Programs"),
      }),
      Effect.provideService(SshPortCheck, (host, port) =>
        Effect.sync(() => {
          asked.push(`${host}:${port}`);
          return answers;
        }),
      ),
    );
  const started = fs.readFileString(log).pipe(Effect.map((text) => text.trimEnd().split("\n")));
  return { open, asked, started, wasStarted: fs.exists(path.join(home, "started")) };
});

describe("openRemoteFolder", () => {
  it.live("gives Linux's file manager the alias, and Windows' WinSCP what it stands for", () =>
    Effect.gen(function* () {
      const linux = yield* withPrograms("linux");
      assert.strictEqual(yield* linux.open(true, "/home/me/a b; id"), "opened");
      assert.deepStrictEqual(linux.asked, ["100.64.0.7:2222"]);
      assert.deepStrictEqual(yield* linux.started, [
        "nemo.desktop",
        "sftp://work/home/me/a%20b%3B%20id/",
      ]);
      const windows = yield* withPrograms("win32");
      assert.strictEqual(yield* windows.open(true, "C:\\Users\\me"), "opened");
      assert.deepStrictEqual(yield* windows.started, ["sftp://me@100.64.0.7:2222/C:/Users/me/"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.each(["linux", "win32"] as const)(
    "starts nothing on %s when the machine does not answer or the path is refused",
    (platform) =>
      Effect.gen(function* () {
        const computer = yield* withPrograms(platform);
        assert.strictEqual(yield* computer.open(false, "C:\\Users\\me"), "no-answer");
        assert.strictEqual(yield* computer.open(true, "/home/\nme"), "refused");
        assert.isFalse(yield* computer.wasStarted);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live.each([
    ["linux", "dav://box:3773/api/folder/a.b/"],
    ["win32", "http://box:3773/api/folder/a.b/"],
  ] as const)("takes T3 Code's own address on %s only where SSH is silent", ([platform, address]) =>
    Effect.gen(function* () {
      const web = "http://box:3773/api/folder/a.b/";
      const silent = yield* withPrograms(platform);
      assert.strictEqual(yield* silent.open(false, "C:\\Users\\me", web), "opened");
      assert.strictEqual((yield* silent.started).at(-1), address);
      const answering = yield* withPrograms(platform);
      assert.strictEqual(yield* answering.open(true, "C:\\Users\\me", web), "opened");
      assert.match((yield* answering.started).at(-1) ?? "", /^sftp:/);
      const refusing = yield* withPrograms(platform);
      assert.strictEqual(yield* refusing.open(false, "/home/me", `${web}?x`), "refused");
      assert.isFalse(yield* refusing.wasStarted);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
