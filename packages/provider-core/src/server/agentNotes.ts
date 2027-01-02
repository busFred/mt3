/** What an agent reads about the notes (beads) of its session. Never a key, which `bd` finds itself. */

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
}

/** `none` is a project of which no notes are known. One the user wants none for is told nothing. */
export type AgentNotes = AgentNotesBook | { readonly kind: "none" };

/** Tells two books apart, and two places of one. New wording of the text alone is no change. */
export const agentNotesKey = (notes: AgentNotes | null | undefined): string | null =>
  notes?.kind !== "book"
    ? null
    : `${notes.bookId} ${"call" in notes.reach ? notes.reach.call : notes.reach.missing}`;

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
  { of, name, reach }: AgentNotesBook,
  actor: string | undefined,
): ReadonlyArray<string> {
  const notes = `The notes of this ${OWNER[of]}, "${label(name)}", are kept with beads (\`bd\`)`;
  const projectRules =
    "Other rules for notes in the project's own AGENTS.md or CLAUDE.md win over these.";
  if ("missing" in reach) {
    return [
      `${notes}, but you cannot reach them: ${MISSING[reach.missing]}. If you need them, say so. Keep no notes elsewhere, and never run \`bd init\`.`,
      projectRules,
    ];
  }
  const call = actor === undefined ? reach.call : `${reach.call} --actor ${actor}`;
  return [
    `${notes} and shared with its other sessions.`,
    `- For these notes, call it only as \`${call} <command>\`, from any folder. Open work: \`ready\`, \`show <id>\`. Saved facts: \`memories [word]\`. Write: \`create "<title>" -d "<text>"\`, \`close <id>\`, \`remember "<fact>"\`.`,
    '- Before you work on a note: `update <id> --claim`. Refused: another session has it. Leave it, unless that session gave you this task. You stop before it is done: `update <id> --append-notes "<what is left>"`, then `unclaim <id>`.',
    `- ${actor === undefined ? "`BEADS_ACTOR` holds your name there" : "`--actor` is your name there"}: this session's thread id.`,
    `- Notes of other projects are not your business.${of === "project" ? "" : " Your project's own, if any: only read them, with `bd --readonly` in its folder."}`,
    "- Never run `bd init`, `bd prime`, `bd sync` or any `bd dolt`, such as push or pull: T3 Code sets notes up, sends and fetches them.",
    "- `bd` does not answer: say so, and keep no notes elsewhere.",
    `- ${projectRules}`,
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
  const lines =
    notes.kind === "none"
      ? [
          "T3 Code knows of no notes for this project. The user's own rules may name a place. Never run `bd init`: the user sets notes up in T3 Code, Settings > Beads > Projects.",
        ]
      : bookLines(notes, actor);
  return ["<agent_notes>", ...lines, "</agent_notes>"].join("\n");
}

/** For a session that was told of other notes before. */
export const agentNotesChange = (notes: AgentNotes | null, actor?: string): string =>
  [
    notes?.kind === "book"
      ? "Note: your notes changed. This replaces what you were told about them before."
      : "Note: the notes you were told about are no longer yours. Write nothing more there.",
    agentNotesInstructions(notes, actor),
  ]
    .filter((part) => part !== "")
    .join("\n");
