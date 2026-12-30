/**
 * T3 Code's own folder for the skills that are the same on all machines. Each version of a plugin is
 * written once, into a folder named after what Git calls its files, and then left alone. Only the
 * links in `live` ever lead elsewhere, and agents have links to those.
 */
// oxlint-disable effecttsgo/node-builtin-import -- links must be told from what they lead to, and are switched by renaming, which Effect's FileSystem cannot do
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type { SkillFile } from "@t3tools/contracts/skillSync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { isLocked, whenUnlocked } from "./lockedFolders.ts";

/** Names of what is being made: ours, and nobody else's. */
const newName = () => `t3-code-new-${NodeCrypto.randomUUID()}`;
const NEW_NAME = /^t3-code-new-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const LEFT_BY_DESKTOPS = [".DS_Store", "Thumbs.db", "desktop.ini"];
/** What Python writes beside the scripts it runs, and what Mac and Windows write in folders that are opened. */
export const isLeftByUse = (name: string, isFolder: boolean) =>
  isFolder ? name === "__pycache__" : LEFT_BY_DESKTOPS.includes(name);
/** An agent that started before an update may still change the version it started with. */
const LOOKS_BACK = 14 * 24 * 60 * 60_000;
/** In the time of this machine, like `2026-01-31 09:05:00`. */
const TIME = new Intl.DateTimeFormat("sv", { dateStyle: "short", timeStyle: "medium" });

export class SkillSyncProblem extends Schema.TaggedError<SkillSyncProblem>()("SkillSyncProblem", {
  message: Schema.String,
}) {}
export const refused = (message: string) => new SkillSyncProblem({ message });

export const orNull = <A>(promise: Promise<A>) =>
  promise.catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null;
    throw cause;
  });
const exists = async (place: string) => (await orNull(NodeFSP.lstat(place))) !== null;
const namesIn = async (folder: string) =>
  ((await orNull(NodeFSP.readdir(folder, { withFileTypes: true }))) ?? [])
    .filter((entry) => !(entry.isFile() && isLeftByUse(entry.name, false)))
    .map(({ name }) => name);

/** What a link says, or false for anything else in its place. Null when nothing is there. */
export const linkAt = async (place: string): Promise<string | false | null> => {
  const found = await orNull(NodeFSP.lstat(place));
  if (found === null) return null;
  return found.isSymbolicLink() ? NodeFSP.readlink(place) : false;
};
export const isLink = async (place: string) => typeof (await linkAt(place)) === "string";

/**
 * What Git calls the files of a folder, `all` of them or without what is left there by use. Null for
 * one without files, which Git does not know.
 */
async function treeOf(
  folder: string,
  algorithm: string,
  all: boolean,
  /** The paths of those that are programs, where files don't say it themselves. */
  programs: ReadonlySet<string> | null,
  prefix = "",
): Promise<Buffer | null> {
  const nameOf = (kind: string, bytes: Uint8Array) =>
    NodeCrypto.createHash(algorithm).update(`${kind} ${bytes.length}\0`).update(bytes).digest();
  const entries: Array<{ readonly order: Buffer; readonly line: Buffer }> = [];
  for (const entry of await NodeFSP.readdir(folder, { withFileTypes: true })) {
    const isPlain = entry.isDirectory() || entry.isFile();
    if (!all && isPlain && isLeftByUse(entry.name, entry.isDirectory())) continue;
    const place = NodePath.join(folder, entry.name);
    const add = (mode: string, id: Buffer, order = entry.name) =>
      entries.push({
        order: Buffer.from(order),
        line: Buffer.concat([Buffer.from(`${mode} ${entry.name}\0`), id]),
      });
    if (entry.isDirectory()) {
      const inside = await treeOf(place, algorithm, all, programs, `${prefix}${entry.name}/`);
      if (inside !== null) add("40000", inside, `${entry.name}/`);
    } else if (entry.isSymbolicLink()) {
      add("120000", nameOf("blob", Buffer.from(await NodeFSP.readlink(place))));
    } else {
      const isProgram =
        programs?.has(prefix + entry.name) ?? ((await NodeFSP.stat(place)).mode & 0o100) !== 0;
      add(isProgram ? "100755" : "100644", nameOf("blob", await NodeFSP.readFile(place)));
    }
  }
  if (entries.length === 0) return null;
  entries.sort((left, right) => Buffer.compare(left.order, right.order));
  return nameOf("tree", Buffer.concat(entries.map(({ line }) => line)));
}

export interface SkillVersion {
  readonly plugin: string;
  readonly place: string;
  /** What it was made as. */
  readonly tree: string;
  /** What is in it now, which is something else once anyone changed it. */
  readonly now: string;
}
export const isChanged = ({ tree, now }: SkillVersion) => tree !== now;

/** The plugin and version a link target below `versions` is in. Null for one that is elsewhere. */
export const versionIn = (versions: string, target: string, path: NodePath.PlatformPath) => {
  const below = path.relative(versions, target);
  const [plugin = "", name = ""] = below.split(path.sep);
  // To another drive of Windows there is no relative path.
  return path.isAbsolute(below) || plugin === ".." || name === "" ? null : { plugin, name };
};

const NOT_ON_WINDOWS = /[<>:"|?*\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;
/** The first path that Windows can't have, or not beside one that differs only in capitals. */
export const pathNotOnWindows = (paths: ReadonlyArray<string>) => {
  const spelled = new Map<string, string>();
  return paths.find((file) => {
    const names = file.split("/");
    return names.some((name, index) => {
      const place = names.slice(0, index + 1).join("/");
      const known = spelled.get(place.toLowerCase());
      spelled.set(place.toLowerCase(), known ?? place);
      return NOT_ON_WINDOWS.test(name) || (known !== undefined && known !== place);
    });
  });
};

const isSqliteError = Schema.is(Schema.Struct({ errcode: Schema.Number }));

const decodePrograms = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/** Windows takes names and paths that differ only in capitals for one. */
export const isSameName = (left: string, right: string, platform: NodeJS.Platform) =>
  left === right || (platform === "win32" && left.toLowerCase() === right.toLowerCase());

/** Where links for an agent's folder are made: on its drive, and where no agent looks for skills. */
const makingFor = (folder: string) =>
  NodePath.join(NodePath.dirname(folder), ".t3-code-skill-links");
const isWithin = (folder: string, target: string) => {
  const below = NodePath.relative(folder, target);
  return !NodePath.isAbsolute(below) && below.split(NodePath.sep)[0] !== "..";
};

/** `agentsFolder` is `~/.agents` by its real path. Changes only under the lock. */
export function skillVersions(agentsFolder: string, platform: NodeJS.Platform) {
  const isWindows = platform === "win32";
  // The only link to a folder that Windows lets everyone make.
  const linkKind = isWindows ? "junction" : "dir";
  const sameName = (left: string, right: string) => isSameName(left, right, platform);
  const own = NodePath.join(agentsFolder, ".t3-code-skills");
  const versions = NodePath.join(own, "versions");
  const live = NodePath.join(own, "live");
  const livePlugin = (plugin: string) => NodePath.join(live, "plugins", plugin);
  const liveSkill = (skill: string) => NodePath.join(live, "skills", skill);
  /** Has what is being made. After a stop that goes, and only that. */
  const unfinished = NodePath.join(own, "unfinished");
  /** Files on Windows don't say that they are programs, so there is a list for each version. */
  const programsOf = (tree: string) => NodePath.join(own, "programs", tree);

  /** Moves or removes something that a program may be using, which only Windows minds. */
  const change = async (run: () => Promise<void>, busy: string) => {
    if (!isWindows) return run();
    try {
      await whenUnlocked(run);
    } catch (cause) {
      throw isLocked(cause) ? refused(busy) : cause;
    }
  };

  /**
   * Windows makes a folder first and then a link of it, and a stop in between leaves the folder. So
   * a link is made in a folder of T3 Code's own and gets its place when it is whole.
   */
  const makeLink = async (target: string, folder: string) => {
    const made = NodePath.join(folder, newName());
    await NodeFSP.mkdir(folder, { recursive: true });
    await NodeFSP.symlink(target, made, linkKind);
    return made;
  };
  /** Only for Windows. Fails with `EEXIST` where something is. */
  const placeLink = async (made: string, place: string) => {
    // A folder or link there makes this fail by itself, but Node would replace a file.
    if (await exists(place)) {
      throw Object.assign(new Error(`EEXIST: ${place} is taken`), { code: "EEXIST" });
    }
    await NodeFSP.rename(made, place);
  };
  const busyLink = (link: string) =>
    `Windows did not let T3 Code change ${link}. Close your agents and check again.`;
  /** This refuses a folder, so what someone put there meanwhile stays. */
  const removeLink = (link: string) => change(() => NodeFSP.unlink(link), busyLink(link));
  /** Takes away the links a stopped `offer` made and did not place, and nothing else. */
  const tidyLinks = async (folder: string) => {
    if (await isLink(folder)) return;
    for (const name of await namesIn(folder)) {
      if (!NEW_NAME.test(name)) continue;
      const place = NodePath.join(folder, name);
      const target = await linkAt(place);
      if (target === false) {
        // Refuses a folder that has something in it.
        await NodeFSP.rmdir(place).catch(() => {});
      } else if (target !== null && isWithin(live, target)) {
        await NodeFSP.unlink(place).catch(() => {});
      }
    }
    await NodeFSP.rmdir(folder).catch(() => {});
  };

  /** The version a live link leads into. */
  const versionAt = async (link: string) => {
    const target = await linkAt(link);
    if (target === null) return null;
    const found = target === false ? null : versionIn(versions, target, NodePath);
    if (found === null) {
      throw refused(`${link} is not as T3 Code left it, so nothing is changed there.`);
    }
    return { plugin: found.plugin, place: NodePath.join(versions, found.plugin, found.name) };
  };
  const look = async (plugin: string, place: string, all = false): Promise<SkillVersion | null> => {
    if (!(await exists(place))) return null;
    // A second folder of the same files has a number after it.
    const [tree = ""] = NodePath.basename(place).split("-");
    const algorithm = tree.length === 40 ? "sha1" : "sha256";
    const listed = isWindows ? await orNull(NodeFSP.readFile(programsOf(tree), "utf8")) : null;
    // Without a list a version with programs counts as changed, so nothing of it is lost.
    const programs = isWindows ? new Set(Option.getOrElse(decodePrograms(listed), () => [])) : null;
    const nameOf = async (whole: boolean) =>
      (await treeOf(place, algorithm, whole, programs))?.toString("hex") ?? "";
    const whole = await nameOf(true);
    // The repository can have such files too. Then they are part of the version.
    return { plugin, place, tree, now: all || whole === tree ? whole : await nameOf(false) };
  };
  /** Whether the version of a plugin that is in use has that skill. */
  const placeOfSkill = async (plugin: string, skill: string) => {
    const version = await versionAt(livePlugin(plugin));
    if (version === null) return null;
    const place = NodePath.join(version.place, "skills", skill);
    return (await exists(NodePath.join(place, "SKILL.md"))) ? place : null;
  };
  /**
   * In one step, so that a link always leads to a whole version. Windows can't rename over a link:
   * after a stop in between there is none, and the next round makes it.
   */
  const point = async (link: string, target: string) => {
    const before = await linkAt(link);
    if (typeof before === "string" && sameName(before, target)) return;
    const next = await makeLink(target, unfinished);
    await NodeFSP.mkdir(NodePath.dirname(link), { recursive: true });
    if (!isWindows) return NodeFSP.rename(next, link);
    if (before !== null) await removeLink(link);
    try {
      await change(() => placeLink(next, link), busyLink(link));
    } catch (cause) {
      if (typeof before === "string") {
        await makeLink(before, unfinished)
          .then((old) => placeLink(old, link))
          .catch(() => {});
      }
      throw cause;
    }
  };
  const isInUse = async (place: string) => {
    for (const kind of ["plugins", "skills"]) {
      for (const name of await namesIn(NodePath.join(live, kind))) {
        const used = await versionAt(NodePath.join(live, kind, name));
        if (used !== null && sameName(used.place, place)) return true;
      }
    }
    return false;
  };
  /** A place in a folder that nothing has yet. */
  const placeIn = async (folder: string, name: string) => {
    await NodeFSP.mkdir(folder, { recursive: true });
    let place = NodePath.join(folder, name);
    for (let count = 2; await exists(place); count += 1) {
      place = NodePath.join(folder, `${name}-${count}`);
    }
    return place;
  };

  return {
    own,
    unfinished,
    sameName,
    livePlugin,
    liveSkill,
    /** Whether a link of that name in an agent's folder is one that T3 Code made. */
    isOurs: (target: string, name: string) =>
      sameName(target, liveSkill(name)) || sameName(target, livePlugin(name)),
    livePlugins: () => namesIn(NodePath.join(live, "plugins")),
    inUse: async (plugin: string) => {
      const version = await versionAt(livePlugin(plugin));
      return version === null ? null : look(plugin, version.place);
    },
    /** The version whose skill of that name is in use. */
    holderOf: (skill: string) => versionAt(liveSkill(skill)),
    changedOld: async (now: number) => {
      const changed: Array<SkillVersion> = [];
      for (const plugin of await namesIn(versions)) {
        const used = await versionAt(livePlugin(plugin));
        for (const name of await namesIn(NodePath.join(versions, plugin))) {
          const place = NodePath.join(versions, plugin, name);
          if (used !== null && sameName(place, used.place)) continue;
          const found = await orNull(NodeFSP.stat(place));
          if (found === null || now - found.mtimeMs > LOOKS_BACK) continue;
          const version = await look(plugin, place);
          if (version !== null && isChanged(version)) changed.push(version);
        }
      }
      return changed;
    },
    /** An unchanged version of these files, made of `files` if there is none. */
    bring: async (plugin: string, tree: string, files: ReadonlyArray<SkillFile> | undefined) => {
      const folder = NodePath.join(versions, plugin);
      const names = await namesIn(folder);
      for (const name of names.filter((one) => one.startsWith(tree))) {
        const version = await look(plugin, NodePath.join(folder, name));
        if (version !== null && !isChanged(version)) return version.place;
      }
      if (files === undefined) return null;
      const making = NodePath.join(unfinished, newName(), tree);
      await NodeFSP.mkdir(making, { recursive: true });
      if (isWindows) {
        const impossible = pathNotOnWindows(files.map(({ path }) => path));
        if (impossible !== undefined) {
          throw refused(`Windows can't have a file named ${impossible}. Rename it in ${plugin}.`);
        }
        const programs = files.flatMap(({ path, isProgram }) => (isProgram ? [path] : []));
        const list = NodePath.join(NodePath.dirname(making), "programs");
        await NodeFSP.writeFile(list, JSON.stringify(programs), { flag: "wx", flush: true });
        await NodeFSP.mkdir(NodePath.dirname(programsOf(tree)), { recursive: true });
        await change(
          () => NodeFSP.rename(list, programsOf(tree)),
          `Windows did not let T3 Code finish the new version of ${plugin}. Check again.`,
        );
      }
      for (const { path, isProgram, data } of files) {
        const place = NodePath.join(making, ...path.split("/"));
        await NodeFSP.mkdir(NodePath.dirname(place), { recursive: true });
        await NodeFSP.writeFile(place, Buffer.from(data, "base64"), {
          mode: isProgram ? 0o755 : 0o644,
          flag: "wx",
          flush: true,
        });
      }
      const made = await look(plugin, making, true);
      if (made === null || isChanged(made)) {
        throw refused(`The new version of ${plugin} did not arrive whole.`);
      }
      const place = await placeIn(folder, tree);
      await change(
        () => NodeFSP.rename(making, place),
        `Windows did not let T3 Code finish the new version of ${plugin}. Check again.`,
      );
      await NodeFSP.rmdir(NodePath.dirname(making));
      return place;
    },
    /** Null takes the plugin away: agents skip links that lead nowhere, so theirs can stay. */
    use: async (plugin: string, place: string | null, now: number) => {
      const link = livePlugin(plugin);
      const before = await versionAt(link);
      // From here on it is looked at for a while, as one that is no longer in use.
      if (before !== null) await orNull(NodeFSP.utimes(before.place, now / 1000, now / 1000));
      if (place === null) await orNull(removeLink(link));
      else await point(link, place);
    },
    /** A skill stays with the plugin that has its name, for as long as that one is in use with it. */
    placeSkills: async (
      plugins: ReadonlyArray<{ readonly name: string; readonly skills: ReadonlyArray<string> }>,
    ) => {
      for (const skill of await namesIn(NodePath.join(live, "skills"))) {
        const link = liveSkill(skill);
        const holder = await versionAt(link);
        const place = holder === null ? null : await placeOfSkill(holder.plugin, skill);
        if (place === null) await orNull(removeLink(link));
        else await point(link, place);
      }
      for (const { name, skills } of plugins) {
        for (const skill of skills) {
          if (await exists(liveSkill(skill))) continue;
          const place = await placeOfSkill(name, skill);
          if (place !== null) await point(liveSkill(skill), place);
        }
      }
    },
    /** Puts a changed version where nobody uses it, and says where. */
    keep: async ({ plugin, place }: SkillVersion, now: number) => {
      const name = `${plugin} ${TIME.format(now).replaceAll(":", "-")}`;
      const kept = await placeIn(NodePath.join(own, "kept"), name);
      await change(async () => {
        if (await isInUse(place)) {
          throw refused(`${place} is in use, so it was not moved. Check again.`);
        }
        await NodeFSP.rename(place, kept);
      }, `A program has a file of your changed ${plugin} open, so it was not moved. It is still in ${place}. Close your agents, then click again.`);
      return kept;
    },
    /**
     * Makes a link in an agent's folder, if nothing is there. Returns why Windows can't, so that
     * the other agents still get theirs.
     */
    offer: async (target: string, folder: string): Promise<string | null> => {
      // Someone else was faster, so it is theirs.
      const unlessTaken = (cause: NodeJS.ErrnoException) => {
        if (cause.code !== "EEXIST") throw cause;
      };
      const place = NodePath.join(folder, NodePath.basename(target));
      if (!isWindows) {
        await NodeFSP.mkdir(folder, { recursive: true });
        await NodeFSP.symlink(target, place, linkKind).catch(unlessTaken);
        return null;
      }
      const making = makingFor(folder);
      if (await isLink(making)) {
        return `${making} is a link that T3 Code did not make, so nothing was linked in ${folder}. Remove it and check again.`;
      }
      try {
        await NodeFSP.mkdir(folder, { recursive: true });
        const made = await makeLink(target, making);
        await whenUnlocked(() => placeLink(made, place)).catch(unlessTaken);
        return null;
      } catch {
        return `Windows could not make a link in ${folder}. That needs a drive of this computer with the NTFS format, and the right to write there.`;
      } finally {
        await tidyLinks(making).catch(() => {});
      }
    },
    /** What a stopped update was making, also for these folders of agents. */
    tidy: async (folders: ReadonlyArray<string>) => {
      for (const folder of isWindows ? folders : []) {
        await tidyLinks(makingFor(folder)).catch(() => {});
      }
      for (const name of await namesIn(unfinished)) {
        if (!NEW_NAME.test(name)) continue;
        const place = NodePath.join(unfinished, name);
        // Never through a link into the version behind it.
        const removal = (await isLink(place))
          ? NodeFSP.unlink(place)
          : NodeFSP.rm(place, { recursive: true, force: true });
        await removal.catch((cause: unknown) => {
          // A virus scanner can be in it. It goes the next time.
          if (!isWindows || !isLocked(cause)) throw cause;
        });
      }
    },
  };
}
export type SkillVersions = ReturnType<typeof skillVersions>;

const ANOTHER_RUNS = "Another T3 Code is updating the skills here. Check again.";
const lockProblem = (file: string, cause: unknown) => {
  // SQLite keeps details above the first byte.
  const code = isSqliteError(cause) ? cause.errcode & 0xff : null;
  if (code === 5) return refused(ANOTHER_RUNS);
  return refused(
    code === 11 || code === 26
      ? `${file} is damaged. Delete it and check again. It holds nothing of yours.`
      : `T3 Code can't open or write ${file}. Check that you may write there and that the disk is not full.`,
  );
};

/** One T3 Code at a time on this machine. The system lets go of the lock when its process ends. */
export const withMachineLock = <A, E, R>(folder: string, run: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => NodeFSP.mkdir(folder, { recursive: true }),
      catch: () => refused("The folder for the skills could not be made."),
    }).pipe(
      Effect.andThen(
        Effect.try({
          try: () => {
            const lock = new NodeSqlite.DatabaseSync(NodePath.join(folder, "lock"));
            try {
              lock.exec("BEGIN EXCLUSIVE");
              return lock;
            } catch (cause) {
              lock.close();
              throw cause;
            }
          },
          catch: (cause) => lockProblem(NodePath.join(folder, "lock"), cause),
        }).pipe(
          Effect.retry({
            while: ({ message }) => message === ANOTHER_RUNS,
            times: 20,
            schedule: Schedule.spaced("250 millis"),
          }),
        ),
      ),
    ),
    () => run,
    (lock) => Effect.sync(() => lock.close()),
  );
