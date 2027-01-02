/** What an agent reads about the notes (beads) of its session. Never a key, which `bd` finds itself. */

import { DECLINED_NOTES_INSTRUCTIONS } from "@t3tools/shared/declinedNotes";

export interface AgentNotesBook {
  readonly kind: "book";
  readonly bookId: string;
  readonly of: "project" | "workspace" | "group";
  readonly name: string;
  readonly reach:
    | {
        /** `bd` with the book's folder, as a shell takes it. */
        readonly call: string;
      }
    /** Why this machine cannot reach it. */
    | { readonly missing: "elsewhere" | "notSetUp" | "noProgram" };
  /**
   * As `call`, for the notes of the project: a session of a group or workspace reads them, and writes
   * only what the user decided for the whole project.
   */
  readonly projectCall?: string;
}

/** `none` is a project of which no notes are known, `declined` one the user wants none for. */
export type AgentNotes = AgentNotesBook | { readonly kind: "none" } | { readonly kind: "declined" };

/**
 * What a session has to hear of once it is another: its book, the place of that, or that the user wants
 * none. New wording of the text alone is no change.
 */
export const agentNotesKey = (notes: AgentNotes | null | undefined): string | null => {
  if (notes?.kind === "declined") return "declined";
  if (notes?.kind !== "book") return null;
  const { bookId, reach, projectCall } = notes;
  const own = `${bookId} ${"call" in reach ? reach.call : reach.missing}`;
  return projectCall === undefined ? own : `${own} ${projectCall}`;
};

const MISSING = {
  elsewhere: "they are kept on another of the user's machines",
  notSetUp: "they are not set up on this machine yet",
  noProgram: "the program `bd` is not on this machine",
} as const;

const OWNER = { project: "project", workspace: "workspace", group: "session group" } as const;

/** Names come from users: one short line that cannot close the block. */
const label = (name: string) =>
  name
    .replaceAll(/[\p{Cc}\p{Zl}\p{Zp}<>`"]/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, 80);

function bookLines(
  { of, name, reach, projectCall }: AgentNotesBook,
  actor: string | undefined,
): ReadonlyArray<string> {
  const notes = `The notes of this ${OWNER[of]}, "${label(name)}", are kept with beads (\`bd\`)`;
  const otherRules = "Rules for notes in any AGENTS.md or CLAUDE.md add to";
  if ("missing" in reach) {
    return [
      `${notes}, but you cannot reach them: ${MISSING[reach.missing]}. If you need them, say so. Keep no notes elsewhere, and never run \`bd init\`.`,
      `${otherRules} this, and do not change it.`,
    ];
  }
  const signed = (one: string) => (actor === undefined ? one : `${one} --actor ${actor}`);
  const call = signed(reach.call);
  return [
    `${notes} and shared with its other sessions.`,
    `- Call these only as \`${call} <command>\`, from any folder. To read them: \`show <id>\`, \`memories [word]\`, \`list\`. Open work you leave: \`create "<title>" -d "<text>"\`. Lasting facts: \`remember "<fact>"\`.`,
    '- Before you work on a note: `update <id> --claim`. Done: `close <id>`. Refused: say why and leave it, unless its holder gave you this task: then do it and report back. Never close or unclaim the note of whoever gave you your task. You stop before yours is done: `update <id> --append-notes "<what is left>"`, then `unclaim <id>`.',
    `- ${actor === undefined ? "`BEADS_ACTOR` holds your name there" : "`--actor` is your name there"}: this session's thread id.`,
    `- Notes of other projects: only when the user asks.${projectCall === undefined ? "" : ` Those of your own project: read them as \`${projectCall} --readonly <command>\`. Write there only what the user decided for the whole project: \`${signed(projectCall)} remember "<decision>"\`.`}`,
    "- Never run `bd init`, `bd prime`, `bd sync`, `bd reclaim` or any `bd dolt`, such as push or pull, and never use `--force`. T3 Code sets notes up, sends and fetches them, and a claim that has expired can still be in use.",
    "- `bd` fails: ask `t3_notes_read`, and say what is wrong. Keep no notes elsewhere.",
    `- ${otherRules} these. Which notes, how to call \`bd\` and what never to run stay as said here.`,
  ];
}

/**
 * `actor` only for an agent whose commands cannot get `BEADS_ACTOR`: with it, each session's text is
 * another, and nothing of it is cached for the next one.
 */
export function agentNotesInstructions(
  notes: AgentNotes | null | undefined,
  actor?: string,
): string {
  if (notes == null) return "";
  if (notes.kind === "declined") return DECLINED_NOTES_INSTRUCTIONS;
  const lines =
    notes.kind === "none"
      ? [
          "T3 Code knows of no notes for this project. The user's own rules may name a place. Never run `bd init`: the user sets notes up in T3 Code, Settings > Beads > Projects.",
        ]
      : bookLines(notes, actor);
  return ["<agent_notes>", ...lines, "</agent_notes>"].join("\n");
}

/** For a session that knows something else: `before` is the key of that. */
export const agentNotesChange = (
  notes: AgentNotes | null,
  before: string | null,
  actor?: string,
): string =>
  [
    agentNotesKey(notes) !== null
      ? "Note: your notes changed. This replaces what you were told about them before."
      : before === "declined"
        ? "Note: it no longer holds that the user wants no notes for this project."
        : "Note: the notes you were told about are no longer yours. Write nothing more there.",
    agentNotesInstructions(notes, actor),
  ]
    .filter((part) => part !== "")
    .join("\n");
