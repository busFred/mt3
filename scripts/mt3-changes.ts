// oxlint-disable effecttsgo/node-builtin-import -- A small script that reads and writes two files.
// Writes docs/user/mt3-changes.md, the readable list of what mt3 adds, from the owner's decisions.
import * as NodeFS from "node:fs";

const DECISIONS = new URL(
  "../.agents/skills/sync-upstream/references/owner-decisions.md",
  import.meta.url,
);
const PAGE = new URL("../docs/user/mt3-changes.md", import.meta.url);
const AREAS = [
  "Session list",
  "Tabs and windows",
  "Workspaces",
  "Chat",
  "Message box",
  "Queue, drafts and waiting",
  "Questions from agents",
  "Notes of agents",
  "Terminal",
  "Machines and updates",
  "Settings, usage and sound",
  "The program itself",
];
const LINE = /^<!-- list: (.+?) \| (.+) -->$/;

export function changesPage(decisions: string): string {
  const areas = new Map(AREAS.map((area): [string, string[]] => [area, []]));
  const lines = decisions.split("\n").filter((line) => line !== "");
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith("**")) continue;
    const [, area = "", text = ""] = LINE.exec(lines[index - 1] ?? "") ?? [];
    const own = areas.get(area);
    if (own === undefined || text === "")
      throw new Error(
        `This entry needs a line "<!-- list: Area | One plain sentence -->" above it, with one of the areas in scripts/mt3-changes.ts: ${line}`,
      );
    own.push(`- ${text}`);
  }
  const sections = [...areas].map(([area, own]) => `## ${area}\n\n${own.join("\n")}\n`);
  return `# What mt3 adds to T3 Code and changes in it

mt3 is an unofficial fork of T3 Code. Each line is one thing that is different here. Most of them belong to the VS Code-like layout.

✓ A program tries this in the real app before each release.

${sections.join("\n")}`;
}

export const writtenPage = () => NodeFS.readFileSync(PAGE, "utf8");
export const currentPage = () => changesPage(NodeFS.readFileSync(DECISIONS, "utf8"));

if (import.meta.main) NodeFS.writeFileSync(PAGE, currentPage());
