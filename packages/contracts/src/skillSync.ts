/**
 * Keeps the plugins of one linked repository the same for every agent on every machine. Each machine
 * has one clone of it, and its agents get links into that. The server with the linked repository
 * packs what was pushed, and the app carries that to the others. Machines never ask each other.
 */
import * as Schema from "effect/Schema";

import { AgentFilePath, PluginName } from "./agentFiles.ts";

export const SKILL_PACK_MAX_BYTES = 20 * 1024 * 1024;

const Digest = Schema.String.check(Schema.isPattern(/^[\da-f]{64}$/));
/** A commit or a folder of one, as Git names it. */
const GitId = Schema.String.check(Schema.isPattern(/^(?:[\da-f]{40}|[\da-f]{64})$/));

export const SkillSyncAgent = Schema.Literals(["claude", "codex", "muse", "antigravity"]);
export type SkillSyncAgent = typeof SkillSyncAgent.Type;

export const SkillSyncPlugin = Schema.Struct({
  name: PluginName,
  version: Schema.NullOr(Schema.String),
  /** Below the repository, with `/` between names; empty for the repository itself. */
  folder: Schema.String.check(
    Schema.isMaxLength(400),
    Schema.isPattern(/^(?!\/)(?!(?:.*\/)?\.\.?(?:\/|$))[^\\\0]*$/),
  ),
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
  /** Asks the remote even if it was asked a moment ago. */
  asksNow: Schema.optionalKey(Schema.Boolean),
});
export type SkillSyncSourceInput = typeof SkillSyncSourceInput.Type;

/** What every machine should have. */
export const SkillSyncWanted = Schema.Struct({
  marketplace: PluginName,
  /** Tells repositories with the same marketplace name apart. */
  repository: Digest,
  /** Where it is pushed, without a sign-in. */
  address: Schema.NonEmptyString.check(Schema.isMaxLength(2_000)),
  commit: GitId,
  plugins: Schema.Array(SkillSyncPlugin).check(Schema.isMaxLength(64)),
});
export type SkillSyncWanted = typeof SkillSyncWanted.Type;

export const SkillSyncPackInput = Schema.Struct({
  folder: AgentFilePath,
  commit: GitId,
  /** What the other machine has already. */
  have: Schema.NullOr(GitId),
});
export type SkillSyncPackInput = typeof SkillSyncPackInput.Type;

/** Base64 of a Git pack. */
export const SkillPack = Schema.Struct({
  data: Schema.String.check(Schema.isMaxLength(Math.ceil(SKILL_PACK_MAX_BYTES / 3) * 4)),
});
export type SkillPack = typeof SkillPack.Type;

export const SkillSyncCopyState = Schema.Literals([
  "current",
  "behind",
  "missing",
  "edited",
  /** The agent has one that T3 Code did not link. */
  "own",
  /** The user linked one of its skills themselves, and that link stays. */
  "own-link",
  "unsupported",
  /** The agent's files could not be read. */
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

/** What only the user can settle. */
export const SkillSyncAsk = Schema.Struct({
  /** Names the plugin, its version or removal, and the account. An answer reaches nothing else. */
  question: Digest,
  kind: Schema.Literals([
    /** Changed in this machine's clone. */
    "edited",
    /** An agent has it from somewhere else, so no link was made. */
    "own",
    /** No longer in the repository; agents here still have it. */
    "left",
  ]),
  plugin: Schema.String,
  agent: Schema.optionalKey(SkillSyncAgent),
  /** Set when the agent has several accounts here. */
  account: Schema.optionalKey(Schema.String),
});
export type SkillSyncAsk = typeof SkillSyncAsk.Type;

export const SkillSyncState = Schema.Struct({
  /** The repository and commit it was asked about; it says nothing about another one. */
  about: Schema.String,
  /** The commit this machine's clone is at. */
  head: Schema.NullOr(GitId),
  /** Whether the wanted commit is here. Without it nothing can be updated. */
  isHeld: Schema.Boolean,
  /** Why nothing can be updated here, in words for the user. */
  error: Schema.NullOr(Schema.String),
  copies: Schema.Array(SkillSyncCopy),
  asks: Schema.Array(SkillSyncAsk),
});
export type SkillSyncState = typeof SkillSyncState.Type;

export const SkillSyncApplyInput = Schema.Struct({
  wanted: SkillSyncWanted,
  /** Needed when an earlier answer said that the commit is not here. */
  pack: Schema.optionalKey(SkillPack),
});
export type SkillSyncApplyInput = typeof SkillSyncApplyInput.Type;

export const SkillSyncApplied = Schema.Struct({
  state: SkillSyncState,
  /** Whether an agent has something else now than before. */
  hasChanged: Schema.Boolean,
});
export type SkillSyncApplied = typeof SkillSyncApplied.Type;

export const SkillSyncAnswerInput = Schema.Struct({
  wanted: SkillSyncWanted,
  question: Digest,
  /**
   * `keep` holds for this version or removal. `replace`: what is there, by the new version.
   * `remove`: a plugin that left. The last two are done now, once, and move what was there aside.
   */
  answer: Schema.Literals(["keep", "replace", "remove"]),
});
export type SkillSyncAnswerInput = typeof SkillSyncAnswerInput.Type;

export const SkillSyncAnswered = Schema.Struct({
  state: SkillSyncState,
  /** Where what was there is now. */
  keptAt: Schema.NullOr(Schema.String),
});
export type SkillSyncAnswered = typeof SkillSyncAnswered.Type;

/** What a state is about. */
export const syncAbout = ({ repository, commit }: Pick<SkillSyncWanted, "repository" | "commit">) =>
  `${repository} ${commit}`;
