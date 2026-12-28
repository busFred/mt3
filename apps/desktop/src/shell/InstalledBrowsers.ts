import type { DesktopInstalledBrowser, DesktopOpenInBrowserInput } from "@t3tools/contracts/ipc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import { isWebUrl } from "@t3tools/shared/url";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { launch, launchEnvironment, readOutput } from "./RemoteFolder.ts";

interface Browser extends DesktopInstalledBrowser {
  readonly command: string;
  /** What to start the command with, for one address. */
  readonly args: (url: string) => ReadonlyArray<string>;
}

const WEB_SCHEMES = ["x-scheme-handler/http", "x-scheme-handler/https"];
// T3 Code can be the web browser of a computer itself, and would only hand the address back.
const OWN_NAME = /t3[ -]?code|t3tools/i;

type IniSections = ReadonlyMap<string, ReadonlyMap<string, string>>;

function parseIni(text: string): IniSections {
  const sections = new Map<string, Map<string, string>>();
  let section: Map<string, string> | undefined;
  for (const line of text.split(/\r?\n/)) {
    const header = /^\[([^\]]+)\]\s*$/.exec(line)?.[1];
    if (header !== undefined) {
      section = sections.get(header) ?? new Map<string, string>();
      sections.set(header, section);
      continue;
    }
    const entry = /^([^#=]+?)\s*=\s*(.*?)\s*$/.exec(line);
    if (section && entry && !section.has(entry[1]!)) section.set(entry[1]!, entry[2]!);
  }
  return sections;
}

const listOf = (value: string | undefined) => (value ?? "").split(";").filter(Boolean);

const unescapeEntryString = (value: string) =>
  value.replace(
    /\\([snrt\\])/g,
    (_, char: string) => ({ s: " ", n: "\n", r: "\r", t: "\t" })[char] ?? char,
  );

/** The arguments of an `Exec` line, as the desktop entry specification splits them. */
function splitExec(exec: string): ReadonlyArray<string> {
  return [...exec.matchAll(/(?:"((?:[^"\\]|\\.)*)"|[^\s"])+/g)].map(([token]) =>
    token.replace(/"((?:[^"\\]|\\.)*)"/g, (_, quoted: string) =>
      quoted.replace(/\\(["`$\\])/g, "$1"),
    ),
  );
}

/** Null for a desktop entry that is hidden, needs a terminal or cannot be started by its command. */
export function parseDesktopEntry(text: string) {
  const entry = parseIni(text).get("Desktop Entry");
  const [command, ...rest] = splitExec(unescapeEntryString(entry?.get("Exec") ?? ""));
  const name = unescapeEntryString(entry?.get("Name") ?? "").replace(/ web browser$/i, "");
  if (!entry || !command || !name) return null;
  if (["NoDisplay", "Hidden", "Terminal"].some((key) => entry.get(key) === "true")) return null;
  const urlArgs = rest.filter((arg) => /%[uUfF]/.test(arg));
  // Inside a longer argument, such as a script for a shell, the address could become a command.
  if (urlArgs.some((arg) => !/^(?:--?[\w-]+=)?%[uUfF]$/.test(arg))) return null;
  return {
    name,
    command,
    tryExec: entry.get("TryExec"),
    opensWeb: listOf(entry.get("MimeType")).some((type) => WEB_SCHEMES.includes(type)),
    args: (url: string) => {
      const args = rest.flatMap((arg) => {
        const filled = arg.replace(/%(.)/g, (_, code: string) =>
          /[uUfF]/.test(code) ? url : code === "%" ? "%" : code === "c" ? name : "",
        );
        return filled === "" ? [] : [filled];
      });
      return urlArgs.length > 0 ? args : [...args, url];
    },
  };
}

/** The entries a `mimeapps.list` adds to, and takes from, the ones that open web addresses. */
export function parseMimeApps(text: string) {
  const sections = parseIni(text);
  const idsIn = (name: string) =>
    WEB_SCHEMES.flatMap((scheme) => listOf(sections.get(name)?.get(scheme)));
  return {
    added: [...idsIn("Default Applications"), ...idsIn("Added Associations")],
    removed: idsIn("Removed Associations"),
  };
}

const listLinuxBrowsers = Effect.fn("InstalledBrowsers.listLinux")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* launchEnvironment;
  const home = env.HOME ?? "";
  const dataHome = env.XDG_DATA_HOME || path.join(home, ".local/share");
  const dataFolders = [
    ...new Set(
      [
        dataHome,
        ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
        // A session started before Flatpak or Snap was installed does not list their folders yet.
        path.join(dataHome, "flatpak/exports/share"),
        "/var/lib/flatpak/exports/share",
        "/var/lib/snapd/desktop",
      ]
        .filter((folder) => path.isAbsolute(folder))
        .map((folder) => path.join(folder, "applications")),
    ),
  ];
  const configFolders = [
    env.XDG_CONFIG_HOME || path.join(home, ".config"),
    ...(env.XDG_CONFIG_DIRS || "/etc/xdg").split(":"),
  ];
  const read = (file: string) => fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));

  // The first file that names an entry decides about it, as does the first folder that holds it.
  const isAssociated = new Map<string, boolean>();
  for (const folder of [...configFolders, ...dataFolders]) {
    const { added, removed } = parseMimeApps(yield* read(path.join(folder, "mimeapps.list")));
    for (const id of added) if (!isAssociated.has(id)) isAssociated.set(id, true);
    for (const id of removed) if (!isAssociated.has(id)) isAssociated.set(id, false);
  }
  const files = new Map<string, string>();
  for (const folder of dataFolders) {
    const entries = yield* fs
      .readDirectory(folder, { recursive: true })
      .pipe(Effect.orElseSucceed(() => []));
    for (const entry of entries) {
      const id = entry.replaceAll("/", "-");
      if (id.endsWith(".desktop") && !files.has(id)) files.set(id, path.join(folder, entry));
    }
  }
  const found = yield* Effect.forEach(
    files,
    ([id, file]) =>
      Effect.gen(function* () {
        const entry = parseDesktopEntry(yield* read(file));
        if (!entry || !(isAssociated.get(id) ?? entry.opensWeb)) return [];
        if (OWN_NAME.test(`${id} ${entry.name}`)) return [];
        const command = yield* resolveCommandPath(entry.command, { env });
        if (command === null) return [];
        if (entry.tryExec && (yield* resolveCommandPath(entry.tryExec, { env })) === null)
          return [];
        return [{ id, name: entry.name, command, args: entry.args } satisfies Browser];
      }),
    { concurrency: 16 },
  );
  return found.flat();
});

/** The browsers in the output of `reg query <StartMenuInternet> /s`, whose words Windows translates. */
export function parseStartMenuInternet(output: string, env: NodeJS.ProcessEnv) {
  const keys = new Map<string, { name?: string; appName?: string; command?: string }>();
  let id: string | undefined;
  let subKey = "";
  for (const line of output.split(/\r?\n/)) {
    const key = /^HKEY_[^\r\n]*?\\StartMenuInternet\\([^\\]+)(.*)$/i.exec(line);
    if (/^HKEY_/i.test(line)) {
      id = key?.[1];
      subKey = key?.[2]?.toLowerCase() ?? "";
      continue;
    }
    const value = /^ {4}(.*?) {4}REG_(?:EXPAND_)?SZ {4}(.*)$/.exec(line);
    if (id === undefined || !value) continue;
    const browser = keys.get(id) ?? {};
    keys.set(id, browser);
    const [, valueName = "", data = ""] = value;
    if (subKey === "\\capabilities" && /^ApplicationName$/i.test(valueName)) {
      if (!data.startsWith("@")) browser.appName = data;
    } else if (/^\(.*\)$/.test(valueName)) {
      if (subKey === "\\shell\\open\\command") browser.command = data;
      else if (subKey === "" && !data.startsWith("@")) browser.name = data;
    }
  }
  return [...keys].flatMap(([keyId, { name, appName, command = "" }]) => {
    const variable = (name: string) =>
      Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
    const expanded = command.replace(
      /%([^%]+)%/g,
      (whole, name: string) => variable(name) ?? whole,
    );
    const executable = /^(?:"([a-z]:\\[^"]+\.exe)"|([a-z]:\\.+?\.exe)(?=\s|$))/i.exec(expanded);
    const file = executable?.[1] ?? executable?.[2];
    // Internet Explorer stays registered on a Windows that no longer has it.
    if (file === undefined || /\\iexplore\.exe$/i.test(file)) return [];
    return [{ id: keyId, name: appName || name || keyId, command: file }];
  });
}

const listWindowsBrowsers = Effect.fn("InstalledBrowsers.listWindows")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const env = yield* launchEnvironment;
  const outputs = yield* Effect.forEach(
    ["HKCU", "HKLM"],
    (hive) =>
      readOutput(
        windowsSystem32Path(env, "reg.exe"),
        ["query", `${hive}\\Software\\Clients\\StartMenuInternet`, "/s"],
        env,
      ),
    { concurrency: "unbounded" },
  );
  const browsers = new Map<string, Browser>();
  for (const { id, name, command } of outputs.flatMap((output) =>
    parseStartMenuInternet(output, env),
  )) {
    const key = command.toLowerCase();
    if (browsers.has(key) || OWN_NAME.test(`${id} ${name}`)) continue;
    if (!(yield* fs.exists(command).pipe(Effect.orElseSucceed(() => false)))) continue;
    browsers.set(key, { id, name, command, args: (url) => [url] });
  }
  return [...browsers.values()];
});

const findBrowsers = Effect.fn("InstalledBrowsers.find")(function* () {
  switch (yield* HostProcess.Platform) {
    case "linux":
      return yield* listLinuxBrowsers();
    case "win32":
      return yield* listWindowsBrowsers();
    default:
      return [];
  }
});

export const listInstalledBrowsers = Effect.map(findBrowsers(), (browsers) =>
  browsers
    .map(({ id, name }) => ({
      id,
      // The same browser from two sources, such as a package and Flatpak.
      name: browsers.some((other) => other.id !== id && other.name === name)
        ? `${name} (${id.replace(/\.desktop$/, "")})`
        : name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name)),
);

/** Looks the browser up again, so the page can only name one that is installed now. */
export const openInInstalledBrowser = Effect.fn("InstalledBrowsers.open")(function* (
  input: DesktopOpenInBrowserInput,
) {
  if (!isWebUrl(input.url)) return false;
  const browser = (yield* findBrowsers()).find(({ id }) => id === input.browserId);
  if (!browser) return false;
  const isLinux = (yield* HostProcess.Platform) === "linux";
  return yield* launch(browser.command, browser.args(new URL(input.url).href), isLinux);
});
