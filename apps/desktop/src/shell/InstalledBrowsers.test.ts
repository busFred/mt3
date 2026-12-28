import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  listInstalledBrowsers,
  openInInstalledBrowser,
  parseDesktopEntry,
  parseStartMenuInternet,
} from "./InstalledBrowsers.ts";

const PAGE = "http://100.64.0.7:3773/a%20b?x=1&y=$(id);z";

const entry = (exec: string, more = "") =>
  `[Desktop Entry]\nName=Firefox Web Browser\nName[de]=Fuchs\nExec=${exec}\nMimeType=text/html;x-scheme-handler/http;\n${more}\n[Desktop Action new]\nName=New\nExec=other\n`;

describe("parseDesktopEntry", () => {
  it.each([
    ["firefox %u", "firefox", [PAGE]],
    ["/snap/bin/firefox", "/snap/bin/firefox", [PAGE]],
    [
      "env HINT=/a.desktop /snap/bin/firefox %U",
      "env",
      ["HINT=/a.desktop", "/snap/bin/firefox", PAGE],
    ],
    [
      "/usr/bin/flatpak run --file-forwarding org.mozilla.firefox @@u %u @@",
      "/usr/bin/flatpak",
      ["run", "--file-forwarding", "org.mozilla.firefox", "@@u", PAGE, "@@"],
    ],
    [
      String.raw`"/opt/My \\$Browser/run" --name=%c %i "a b" %% %u`,
      "/opt/My $Browser/run",
      ["--name=Firefox", "a b", "%", PAGE],
    ],
  ])("splits %s", (exec, command, args) => {
    const parsed = parseDesktopEntry(entry(exec));
    assert.strictEqual(parsed?.name, "Firefox");
    assert.strictEqual(parsed?.command, command);
    assert.deepStrictEqual(parsed?.args(PAGE), args);
    assert.isTrue(parsed?.opensWeb);
  });

  it.each(["NoDisplay=true", "Hidden=true", "Terminal=true"])("leaves out %s", (line) => {
    assert.isNull(parseDesktopEntry(entry("firefox %u", line)));
  });

  it("leaves out a command that puts the address inside a script", () => {
    assert.isNull(parseDesktopEntry(entry('sh -c "firefox %u"')));
    assert.deepStrictEqual(parseDesktopEntry(entry("browser --url=%u"))?.args(PAGE), [
      `--url=${PAGE}`,
    ]);
  });
});

it("reads the browsers Windows lists, in any language", () => {
  const root = String.raw`HKEY_LOCAL_MACHINE\Software\Clients\StartMenuInternet`;
  const output = [
    `${root}\\Firefox-308046B0AF4A39CB`,
    "    (Standard)    REG_SZ    Mozilla Firefox",
    "",
    `${root}\\Firefox-308046B0AF4A39CB\\Capabilities`,
    "    ApplicationName    REG_SZ    Firefox",
    "    ApplicationIcon    REG_SZ    C:\\x.exe,0",
    "",
    `${root}\\Firefox-308046B0AF4A39CB\\shell\\open\\command`,
    String.raw`    (Standard)    REG_SZ    "C:\Program Files\Mozilla Firefox\firefox.exe"`,
    "",
    `${root}\\IEXPLORE.EXE\\shell\\open\\command`,
    String.raw`    (Standard)    REG_SZ    C:\Program Files\Internet Explorer\iexplore.exe`,
    "",
    `${root}\\Brave\\Capabilities`,
    "    ApplicationName    REG_SZ    @C:\\brave.exe,-1",
    "",
    `${root}\\Brave\\shell\\open\\command`,
    String.raw`    (Standard)    REG_EXPAND_SZ    %ProgramFiles%\Brave\brave.exe --flag`,
    "",
    `${root}\\Script\\shell\\open\\command`,
    String.raw`    (Standard)    REG_SZ    C:\Tools\open.cmd`,
  ].join("\r\n");
  assert.deepStrictEqual(
    parseStartMenuInternet(output, { PROGRAMFILES: String.raw`C:\Program Files` }),
    [
      {
        id: "Firefox-308046B0AF4A39CB",
        name: "Firefox",
        command: String.raw`C:\Program Files\Mozilla Firefox\firefox.exe`,
      },
      { id: "Brave", name: "Brave", command: String.raw`C:\Program Files\Brave\brave.exe` },
    ],
  );
});

it.live("lists Linux's browsers, and starts only one of them, with only a web address", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-browsers-" });
    const log = path.join(home, "log");
    const write = Effect.fnUntraced(function* (file: string, text: string) {
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, text);
    });
    const program = path.join(home, "bin/browser");
    yield* write(program, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\n`);
    yield* fs.chmod(program, 0o755);
    const own = path.join(home, ".local/share/applications");
    const system = path.join(home, "share/applications");
    const flatpak = path.join(home, ".local/share/flatpak/exports/share/applications");
    const named = (name: string, more = "") =>
      entry("browser --page %u", more).replace("Firefox Web Browser", name);
    yield* write(path.join(system, "firefox.desktop"), entry("browser --page %u"));
    yield* write(path.join(flatpak, "org.mozilla.firefox.desktop"), named("Firefox"));
    yield* write(path.join(system, "removed.desktop"), named("Removed"));
    yield* write(path.join(system, "hidden.desktop"), named("Hidden Below"));
    yield* write(path.join(own, "hidden.desktop"), named("Hidden Below", "Hidden=true"));
    yield* write(path.join(system, "gone.desktop"), named("Gone", "TryExec=/none/gone"));
    yield* write(path.join(system, "com.t3tools.T3Code.desktop"), named("T3 Code"));
    yield* write(
      path.join(system, "kde/added.desktop"),
      "[Desktop Entry]\nName=Added\nExec=browser",
    );
    yield* write(path.join(system, "editor.desktop"), "[Desktop Entry]\nName=Editor\nExec=browser");
    yield* write(
      path.join(home, ".config/mimeapps.list"),
      "[Added Associations]\nx-scheme-handler/https=kde-added.desktop;\n[Removed Associations]\nx-scheme-handler/http=removed.desktop;\n",
    );
    const here = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.Environment, {
          PATH: `${path.join(home, "bin")}:/usr/bin:/bin`,
          HOME: home,
          XDG_DATA_DIRS: path.join(home, "share"),
          XDG_CONFIG_DIRS: path.join(home, "xdg"),
        }),
      );
    const listed = yield* here(listInstalledBrowsers);
    // The computer that runs the test may have Flatpak or Snap browsers of its own.
    assert.includeDeepMembers(
      [...listed],
      [
        { id: "kde-added.desktop", name: "Added" },
        { id: "firefox.desktop", name: "Firefox (firefox)" },
        { id: "org.mozilla.firefox.desktop", name: "Firefox (org.mozilla.firefox)" },
      ],
    );
    const ids = listed.map(({ id }) => id);
    for (const id of ["removed", "hidden", "gone", "editor", "com.t3tools.T3Code"]) {
      assert.notInclude(ids, `${id}.desktop`);
    }

    const open = (browserId: string, url: string) =>
      here(openInInstalledBrowser({ browserId, url }));
    assert.isFalse(yield* open("firefox.desktop", "file:///etc/passwd"));
    assert.isFalse(yield* open("firefox.desktop", "javascript:alert(1)"));
    assert.isFalse(yield* open("firefox.desktop", "--profile=/tmp"));
    assert.isFalse(yield* open("editor.desktop", PAGE));
    assert.isFalse(yield* open("/bin/sh", PAGE));
    assert.isFalse(yield* fs.exists(log));
    assert.isTrue(yield* open("firefox.desktop", PAGE));
    assert.strictEqual(yield* fs.readFileString(log), `--page\n${PAGE}\n`);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
