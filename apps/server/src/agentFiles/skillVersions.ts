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
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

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

/**
 * What Git calls the files of a folder, `all` of them or without what is left there by use. Null for
 * one without files, which Git does not know.
 */
async function treeOf(folder: string, algorithm: string, all: boolean): Promise<Buffer | null> {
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
      const inside = await treeOf(place, algorithm, all);
      if (inside !== null) add("40000", inside, `${entry.name}/`);
    } else if (entry.isSymbolicLink()) {
      add("120000", nameOf("blob", Buffer.from(await NodeFSP.readlink(place))));
    } else {
      const { mode } = await NodeFSP.stat(place);
      add(mode & 0o100 ? "100755" : "100644", nameOf("blob", await NodeFSP.readFile(place)));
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

/** `agentsFolder` is `~/.agents` by its real path. Changes only under the lock. */
export function skillVersions(agentsFolder: string) {
  const own = NodePath.join(agentsFolder, ".t3-code-skills");
  const versions = NodePath.join(own, "versions");
  const live = NodePath.join(own, "live");
  const livePlugin = (plugin: string) => NodePath.join(live, "plugins", plugin);
  const liveSkill = (skill: string) => NodePath.join(live, "skills", skill);
  /** Has what is being made. After a stop that goes, and only that. */
  const unfinished = NodePath.join(own, "unfinished");

  /** The version a live link leads into. */
  const versionAt = async (link: string) => {
    const target = await linkAt(link);
    if (target === null) return null;
    const [plugin = "..", name] =
      target === false ? [] : NodePath.relative(versions, target).split(NodePath.sep);
    if (plugin === ".." || name === undefined) {
      throw refused(`${link} is not as T3 Code left it, so nothing is changed there.`);
    }
    return { plugin, place: NodePath.join(versions, plugin, name) };
  };
  const look = async (plugin: string, place: string, all = false): Promise<SkillVersion | null> => {
    if (!(await exists(place))) return null;
    // A second folder of the same files has a number after it.
    const [tree = ""] = NodePath.basename(place).split("-");
    const nameOf = async (whole: boolean) =>
      (await treeOf(place, tree.length === 40 ? "sha1" : "sha256", whole))?.toString("hex") ?? "";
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
  /** In one step, so that a link always leads to a whole version. */
  const point = async (link: string, target: string) => {
    if ((await linkAt(link)) === target) return;
    const next = NodePath.join(unfinished, newName());
    await NodeFSP.mkdir(unfinished, { recursive: true });
    await NodeFSP.mkdir(NodePath.dirname(link), { recursive: true });
    await NodeFSP.symlink(target, next, "dir");
    await NodeFSP.rename(next, link);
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
    livePlugin,
    liveSkill,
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
          if (place === used?.place) continue;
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
      await NodeFSP.rename(making, place);
      await NodeFSP.rmdir(NodePath.dirname(making));
      return place;
    },
    /** Null takes the plugin away: agents skip links that lead nowhere, so theirs can stay. */
    use: async (plugin: string, place: string | null, now: number) => {
      const link = livePlugin(plugin);
      const before = await versionAt(link);
      // From here on it is looked at for a while, as one that is no longer in use.
      if (before !== null) await orNull(NodeFSP.utimes(before.place, now / 1000, now / 1000));
      if (place === null) await orNull(NodeFSP.unlink(link));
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
        if (place === null) await orNull(NodeFSP.unlink(link));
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
      await NodeFSP.rename(place, kept);
      return kept;
    },
    /** What a stopped update was making. */
    tidy: async () => {
      for (const name of await namesIn(unfinished)) {
        if (!NEW_NAME.test(name)) continue;
        await NodeFSP.rm(NodePath.join(unfinished, name), { recursive: true, force: true });
      }
    },
  };
}
export type SkillVersions = ReturnType<typeof skillVersions>;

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
          catch: () => refused("Another T3 Code is updating the skills here. Check again."),
        }).pipe(Effect.retry({ times: 20, schedule: Schedule.spaced("250 millis") })),
      ),
    ),
    () => run,
    (lock) => Effect.sync(() => lock.close()),
  );
