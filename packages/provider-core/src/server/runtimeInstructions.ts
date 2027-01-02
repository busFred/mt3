import type { AgentFeedbackMode } from "@t3tools/contracts/settings";

import { type AgentNotes, agentNotesInstructions } from "./agentNotes.ts";
import type { ProviderAdapterRuntimePolicy } from "./ProviderAdapter.ts";

/** Omit feedback instructions when the tool is disabled. */
export const AGENT_FEEDBACK_INSTRUCTIONS = {
  off: "",
  "on-request": "Use `t3_feedback` only when the user asks you to send T3 feedback.",
  auto: "`t3_feedback` reports are wanted and cheap. Send one, then continue, when a T3 tool or `t3` command fails or gives a wrong result, the user corrects how you use T3 Code, or a T3 capability you looked for is missing. Once per problem; also when the user asks. Only about T3 Code, never the user's code or other tools.",
} satisfies Record<AgentFeedbackMode, string>;

export const PSEUDOCODE_INSTRUCTIONS =
  "LaTeX algorithm environments in a ```pseudocode fence are drawn as typeset pseudocode.";

/** The whole rules, as `figure_guide` returns them. */
export const FIGURE_GUIDE = `A \`\`\`figure block is drawn as a plain paper figure. Use one for a status, a report or a comparison with several numbers or pieces of work, never for a yes/no or a single number. Numbers are given, read or measured; mark a guess with ~. Never a figure alone: a heading or bold line above, a sentence on what it means below. Caption, table (columns two or more spaces apart, also after the longest cell, - for a missing value), then settings and what each column after the first (at most 8) means, never a row:
\`\`\`figure
Time to open. Lower is better. Average of 3 starts; ranges: fastest and slowest.

Files  Full           Parts
100    1.0 (0.9-1.1)  0.9
3,000  4.5 (4.2-4.7)  ~1.2

Kind: lines
Axis: Time (seconds)
Runs: 3
Full: reads every file
Parts: reads only what is on screen
\`\`\`
Kind is lines, bars, points, histogram, boxes, map or work. Runs is for lines, bars and points; for the others the caption says it. Axis says what the values are, never the first column, and ends with the unit in brackets, or (count) or (no unit). A spread stands in the value's cell as above, not in columns of its own. Points: the first column is x, each other one the y of a method. In a histogram or boxes a column is a method and a row a run, numbered in the first column; give every run, the app works out the rest and draws the runs beside the boxes. A histogram has one method; compare two as panels. File (.csv, .tsv or .txt, at most 1 MB) can replace any table but that of a work list. A table has at most 2,000 lines. A work list has the columns Work, State (done, running, waiting, needs you, failed, paused), Done (5 of 8) and Since, and no Axis; here you explain lines, not columns. It stands alone, never as a panel:
\`\`\`figure
The import at 10:30.

Work    State      Done    Since
Tables  done       6 of 6  09:10
Import  running    3 of 8  10:05
Switch  needs you  -       -

Kind: work
\`\`\`
A map is a grid, the top row first, that your script writes to a file, up to 512 by 512 and 1 MB, so round the numbers, never retyped. It holds plain numbers, or - for a missing one, and no ~:
\`\`\`figure
Share after one hour; crosses: the tests.

File: /abs/grid.csv
Kind: map
Axis: Share (no unit)
Rows: Pixel row, 32 to 0
Columns: Pixel column
Contours: 0.2, 0.5
Mark Test 1: 10 21, 23 11
\`\`\`
A mark has its column, then its row. Only where they help: \`Log: x and y\` for lines and points, \`Ranges: band\` for lines, \`Goal: 0.01\` for lines, bars, points and boxes, \`Colors: blue\` (viridis, gray, blue to red) for a map; readers can change them, so the caption names no color.
Several plots in one figure: the caption and shared settings at the top, then \`(a) Title\` with its own table or File and settings, \`(b) Title\` and so on. A figure replaces the chart through \`html_preview\`, unless the user asks for that one or a figure cannot draw it. In a main session, \`t3_update_write\`, if you have it, keeps a page on a topic the user will come back to.`;

export const FIGURE_INSTRUCTIONS = `<figures>
A \`\`\`figure block in your answer is drawn as a plain paper figure. Write one when a chart, plot or status is wanted, or to compare several numbers, never for a yes/no or a single number. \`html_preview\` and image files are for charts only when the user names them or a figure cannot draw it. Numbers are given, read or measured; mark a guess with ~. A bold line, then the block: caption, table (columns two or more spaces apart, also after the longest cell, - for a missing value), settings and what each column after the first (at most 8) means, never a row. Below it, always a sentence on what it means:
**Reading parts is faster**
\`\`\`figure
Time to open. Lower is better. Average of 3 starts; ranges: fastest and slowest.

Files  Full           Parts
100    1.0 (0.9-1.1)  0.9
3,000  4.5 (4.2-4.7)  ~1.2

Kind: lines
Axis: Time (seconds)
Full: reads every file
Parts: reads only what is on screen
\`\`\`
With 3,000 files, parts should need about a quarter of the time; their 1.2 is a guess.

Kind is lines or bars; write both from this text alone. A spread stands in the value's cell, as above. Lines can have \`Log: x\`, \`Log: y\` or \`Log: x and y\`. Axis says what the values are and ends with the unit in brackets, or (count) or (no unit). A map or heatmap, points, a histogram, boxes, a status of work, several plots in one figure and a table from a file are figures too, by rules not given here: call \`figure_guide\` first.
</figures>`;

/** For a session without T3 Code's tools, which cannot call `figure_guide`. */
const FIGURE_INSTRUCTIONS_WITHOUT_TOOLS = `<figures>\n${FIGURE_GUIDE}\n</figures>`;

/** Session-invariant; harnesses with a native system-prompt append can carry it once per session. */
export const PULL_REQUEST_LINKING_INSTRUCTIONS = `<pull_request_linking>
Link each PR you create, take over, or push to: link_pull_request, or link_pull_requests for several, full URL, every stack layer, as your next call. Host tools don't link for you. If linking fails, say so. Skip PRs you only read or review and PRs named only as background. Call watch_pull_request when asked to monitor or babysit, or when work you were asked to do, such as a merge, still waits on checks or reviews, even after an earlier unwatch. Finish any needed branch update and push first, then watch and end your turn. Otherwise act now or hand back. Delegated children never watch, even if the brief says babysit. After PR work, a child's last line is: PR <full URL>, head <SHA>, checks and reviews <state>. Links and watches persist across pushes. For PR waits, no sleep, loops, gh --watch, Monitor or ScheduleWakeup. Before handback, call unwatch_pull_request on any PR you watch. When pull_request_* tools are listed, use them, ci_logs and ci_rerun for PRs and checks, not forge CLIs, unless the user asks. pull_request_create links for you.
If available, call link_issue for each issue you take on or file, even via CLI; skip issues you only read.
</pull_request_linking>`;

/** Omit model and effort when the harness can change them without resending this text. */
export function buildRuntimeInstructions(runtime: {
  readonly harness: string;
  readonly agentFeedback?: AgentFeedbackMode;
  /** The user has pseudocode drawn. Off, the text must stay as it is: agents have it cached. */
  readonly pseudocode?: boolean | undefined;
  /** The user has figures drawn. Off, the text must stay as it is, too. */
  readonly figures?: boolean | undefined;
  /** False when the session has none of T3 Code's tools, so not `figure_guide` either. */
  readonly figureGuide?: boolean;
  readonly model?: string | undefined;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
  /** False when the session's system prompt already carries the linking instructions. */
  readonly pullRequestLinking?: boolean;
  /** Adds the folder list of a multi-folder thread. */
  readonly runtimePolicy?: Pick<ProviderAdapterRuntimePolicy, "cwd" | "workspace"> | undefined;
  /** Absent for a session that is told nothing about notes, so its text stays as it is. */
  readonly notes?: AgentNotes | undefined;
  /** Set when the agent's commands cannot get `BEADS_ACTOR`. */
  readonly notesActor?: string | undefined;
}): string {
  const harness = toSingleLine(runtime.harness);
  const model = toSingleLine(runtime.model ?? "");
  const modelName = toSingleLine(runtime.modelName ?? "");
  const effort = toSingleLine(runtime.reasoningEffort ?? "");
  const modelLabel =
    modelName && modelName !== model ? `${modelName} (model slug: ${model})` : model;
  const modelInfo = model && !isUnnamedSetting(model) ? `, as ${modelLabel}` : "";
  const effortInfo = effort && !isUnnamedSetting(effort) ? ` with ${effort} reasoning effort` : "";
  const runtimeInfo = `<runtime_info>In case you're asked: you are running in T3 Code through the ${harness} harness${modelInfo}${effortInfo}. No need to mention this otherwise. You can embed images, video, and audio using Markdown image syntax with absolute file paths. Link every other file you cite or produce by its absolute path, as in [http.ts:42](/abs/path/http.ts:42), so the user can open it in T3 Code's files viewer.${runtime.pseudocode === true ? ` ${PSEUDOCODE_INSTRUCTIONS}` : ""}</runtime_info>`;
  const feedbackLine = AGENT_FEEDBACK_INSTRUCTIONS[runtime.agentFeedback ?? "off"];
  const feedback = feedbackLine ? `\n${feedbackLine}` : "";
  const workspace =
    runtime.runtimePolicy === undefined ? "" : buildWorkspaceInstructions(runtime.runtimePolicy);
  const notes = agentNotesInstructions(runtime.notes, runtime.notesActor);
  const linked =
    runtime.pullRequestLinking === false
      ? runtimeInfo
      : `${runtimeInfo}\n\n${PULL_REQUEST_LINKING_INSTRUCTIONS}`;
  return [
    linked + feedback,
    ...(runtime.figures === true
      ? [runtime.figureGuide === false ? FIGURE_INSTRUCTIONS_WITHOUT_TOOLS : FIGURE_INSTRUCTIONS]
      : []),
    ...(workspace === "" ? [] : [workspace]),
    ...(notes === "" ? [] : [notes]),
  ].join("\n\n");
}

const isUnnamedSetting = (value: string) => /^(auto|default)$/i.test(value);

function toSingleLine(value: string): string {
  return value.replaceAll(/\s+/g, " ").trim();
}

// Codex truncates context entries over 4,000 bytes, and this block is sent as its own entry.
const WORKSPACE_INSTRUCTIONS_MAX_BYTES = 3_600;
const FOLDER_NAME_MAX_LENGTH = 64;
// Control characters and Unicode line separators would let a name or path add lines.
const LINE_BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const textEncoder = new TextEncoder();

const byteLength = (value: string) => textEncoder.encode(value).length;

/** Names come from users and disk; keep each one a short label that cannot close the block. */
function folderLabel(name: string): string {
  const label = Array.from(
    name.replaceAll(LINE_BREAKING, " ").replaceAll(/[<>`]/g, " ").replaceAll(/\s+/g, " ").trim(),
  );
  if (label.length === 0) return "folder";
  return label.length > FOLDER_NAME_MAX_LENGTH
    ? `${label.slice(0, FOLDER_NAME_MAX_LENGTH - 1).join("")}…`
    : label.join("");
}

const folderPath = (value: string) =>
  value.replaceAll(LINE_BREAKING, "?").replaceAll("<", "‹").replaceAll(">", "›");

/** Lists a multi-folder thread's folders. Empty for single-folder threads, so their text is unchanged. */
export function buildWorkspaceInstructions(
  runtimePolicy: Pick<ProviderAdapterRuntimePolicy, "cwd" | "workspace">,
): string {
  const workspace = runtimePolicy.workspace;
  if (workspace === undefined || workspace.folders.length === 0) return "";
  const head = [
    "<workspace_folders>",
    "This project spans several folders. Each Git repository has its own history and branches: run Git commands inside the repository you change, and commit each one separately.",
    ...(runtimePolicy.cwd === null
      ? []
      : [`- Your working directory: ${folderPath(runtimePolicy.cwd)}`]),
  ];
  const tail = ["</workspace_folders>"];
  const entries = workspace.folders.map(
    (folder) =>
      `- ${folderLabel(folder.name)} (${folder.isGitRepository ? "Git repository" : "folder"}): ${folderPath(folder.path)}`,
  );
  // Reserve room for the line that counts folders left out.
  let budget = WORKSPACE_INSTRUCTIONS_MAX_BYTES - byteLength([...head, ...tail].join("\n")) - 32;
  const shown: Array<string> = [];
  for (const entry of entries) {
    budget -= byteLength(entry) + 1;
    if (budget < 0) break;
    shown.push(entry);
  }
  const hidden = entries.length - shown.length;
  return [...head, ...shown, ...(hidden > 0 ? [`- Not listed: ${hidden} more`] : []), ...tail].join(
    "\n",
  );
}
