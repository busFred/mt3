/**
 * Keeps the plugins of one linked repository the same for every agent on every machine. Each version
 * of a plugin gets a folder of its own there, which agents reach through links. The server with the
 * linked repository reads what was pushed, and the app carries that to the others. Machines never ask
 * each other.
 */
import * as Schema from "effect/Schema";

import { AgentFilePath, PluginName } from "./agentFiles.ts";

export const SKILL_PACK_MAX_BYTES = 20 * 1024 * 1024;
const MAX_PLUGINS = 64;

const Digest = Schema.String.check(Schema.isPattern(/^[\da-f]{64}$/));
/** A commit or a folder of one, as Git names it. */
const GitId = Schema.String.check(Schema.isPattern(/^(?:[\da-f]{40}|[\da-f]{64})$/));
/** Below a folder, with `/` between names; never out of it. */
const PathBelow = Schema.String.check(
  Schema.isMaxLength(400),
  Schema.isPattern(/^(?!\/)(?!(?:.*\/)?\.\.?(?:\/|$))[^\\\0]+$/),
);

export const SkillSyncAgent = Schema.Literals(["claude", "codex", "muse", "antigravity"]);
export type SkillSyncAgent = typeof SkillSyncAgent.Type;

export const SkillSyncPlugin = Schema.Struct({
  name: PluginName,
  version: Schema.NullOr(Schema.String),
  /** Its files, as Git names them all together. */
  tree: GitId,
  skills: Schema.Array(PluginName).check(Schema.isMaxLength(500)),
  /** The agents that can load it from a link. */
  agents: Schema.Array(SkillSyncAgent),
  /** Whether it brings scripts that run by themselves, which only Claude does from a link. */
  hasScripts: Schema.Boolean,
});
export type SkillSyncPlugin = typeof SkillSyncPlugin.Type;

export const SkillSyncSourceInput = Schema.Struct({
  folder: AgentFilePath,
  /** Nobody waits for the answer, so a slow remote is given up on soon. */
  isBackground: Schema.optionalKey(Schema.Boolean),
});
export type SkillSyncSourceInput = typeof SkillSyncSourceInput.Type;

/** What every machine should have. */
export const SkillSyncWanted = Schema.Struct({
  /** Tells one repository from another. */
  repository: Digest,
  commit: GitId,
  plugins: Schema.Array(SkillSyncPlugin).check(Schema.isMaxLength(MAX_PLUGINS)),
});
export type SkillSyncWanted = typeof SkillSyncWanted.Type;

const Trees = Schema.Array(GitId).check(Schema.isMaxLength(MAX_PLUGINS));
export const SkillSyncPackInput = Schema.Struct({
  folder: AgentFilePath,
  commit: GitId,
  /** Which plugins the other machine lacks. With none it only asks whether they are still offered. */
  trees: Trees,
});
export type SkillSyncPackInput = typeof SkillSyncPackInput.Type;

export const SkillFile = Schema.Struct({
  path: PathBelow,
  isProgram: Schema.Boolean,
  /** Base64. */
  data: Schema.String.check(Schema.isMaxLength(Math.ceil(SKILL_PACK_MAX_BYTES / 3) * 4)),
});
export type SkillFile = typeof SkillFile.Type;

/** All files of each plugin that was asked for. */
export const SkillPack = Schema.Struct({
  plugins: Schema.Array(Schema.Struct({ tree: GitId, files: Schema.Array(SkillFile) })).check(
    Schema.isMaxLength(MAX_PLUGINS),
  ),
});
export type SkillPack = typeof SkillPack.Type;

export const SkillSyncCopyState = Schema.Literals([
  "current",
  "behind",
  "missing",
  /** Changed on this machine. */
  "edited",
  /** The agent has a plugin or skill of that name from somewhere else, so T3 Code does nothing. */
  "own",
  "unsupported",
  /** It could not be read. */
  "unknown",
]);
export type SkillSyncCopyState = typeof SkillSyncCopyState.Type;

/** One plugin in one account of an agent. */
export const SkillSyncCopy = Schema.Struct({
  agent: SkillSyncAgent,
  plugin: PluginName,
  state: SkillSyncCopyState,
});
export type SkillSyncCopy = typeof SkillSyncCopy.Type;

/** What only the user can settle. Until then nothing of it is changed. */
export const SkillSyncAsk = Schema.Struct({
  /** Stands for what was seen. An answer is refused once anything of it is different. */
  question: Digest,
  kind: Schema.Literals([
    /** The version in use was changed. The answer moves it aside and brings the new one. */
    "changed",
    /** A version that is no longer in use was changed. The answer moves it aside. */
    "changedOld",
    /** The plugin left the repository; agents here still have it. The answer takes it from them. */
    "left",
  ]),
  /** The plugin. */
  name: Schema.String,
});
export type SkillSyncAsk = typeof SkillSyncAsk.Type;

/** A machine that can't look at all fails instead, so that nothing passes for known. */
export const SkillSyncState = Schema.Struct({
  /** The repository and commit it was asked about; it says nothing about another one. */
  about: Schema.String,
  /** The plugins whose files it lacks. */
  needs: Trees,
  /** Why something could not be read or updated here, in words for the user. */
  error: Schema.NullOr(Schema.String),
  copies: Schema.Array(SkillSyncCopy),
  /** What can't be done here at all and why, in words for the user. */
  notes: Schema.optionalKey(Schema.Array(Schema.String)),
  asks: Schema.Array(SkillSyncAsk),
  /** Where a changed version is now that an answer just moved aside. */
  keptAt: Schema.NullOr(Schema.String),
});
export type SkillSyncState = typeof SkillSyncState.Type;

export const SkillSyncApplyInput = Schema.Struct({
  wanted: SkillSyncWanted,
  /** What an earlier answer said it lacks. */
  pack: Schema.optionalKey(SkillPack),
  /** What the user said yes to. */
  question: Schema.optionalKey(Digest),
});
export type SkillSyncApplyInput = typeof SkillSyncApplyInput.Type;

/** What a state is about. */
export const syncAbout = ({ repository, commit }: Pick<SkillSyncWanted, "repository" | "commit">) =>
  `${repository} ${commit}`;
