// oxlint-disable effecttsgo/node-builtin-import -- builds real folders for the search
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { findLatexSource, latexLineFinder } from "./latexSource.ts";

const SOURCE = String.raw`\section{Words} \label{sec:words}
% the front thread of an old draft, which no reader sees
Every page uses the same few words, so they are listed here once.
\begin{tabularx}{\linewidth}{LL}\toprule
Lead & The agent that answers for one card; see \cref{sec:lead} for more.\\
Top card, \textbf{front thread} & The first card of a tree, and its main thread.\\
Caf\'e office & A place where agents wait for work of their own.\\
\end{tabularx}

\section{Starting}
You always talk to the front thread, which hands the work on.
It never does the work itself, so that it can answer you at any time.
`;

const TABLE_PAGE = {
  before: "Lead The agent that answers for one card; see Section 3 for more.\nTop card, ",
  marked: "front thread",
  after: " The first card of a tree, and its main thread.\nCafé oﬃce A place where agents wait",
};

it("takes the place whose surroundings match the page, not the first with the same words", () => {
  const find = latexLineFinder(TABLE_PAGE)!;
  assert.include(find(SOURCE), { startLine: 6, endLine: 6 });
  const inText = latexLineFinder({
    before: "2 Starting\nYou always talk to the ",
    marked: "front thread, which hands the work on. It never does the work it-\nself",
    after: ", so that it can answer you at any time.",
  })!;
  assert.include(inText(SOURCE), { startLine: 11, endLine: 12 });
});

it("names the very words, and takes a few bare words only when they stand in one place", () => {
  const cut = (marked: string, page = { before: "", after: "" }) => {
    const lines = latexLineFinder({ ...page, marked })!(SOURCE)!;
    const rows = SOURCE.split("\n").slice(lines.startLine - 1, lines.endLine);
    rows[rows.length - 1] = rows.at(-1)!.slice(0, lines.endColumn - 1);
    rows[0] = rows[0]!.slice(lines.startColumn - 1);
    return [lines.score > 0, lines.startLine, rows.join("\n")];
  };
  assert.deepEqual(cut("front thread", TABLE_PAGE), [true, 6, "front thread"]);
  assert.deepEqual(cut("Café oﬃce"), [true, 7, "Caf\\'e office"]);
  assert.deepEqual(cut("It never does the work it-\nself, so that it can answer"), [
    true,
    12,
    "It never does the work itself, so that it can answer",
  ]);
  assert.isFalse(cut("front thread")[0]);
  assert.isNull(latexLineFinder({ before: "", marked: "is", after: "" }));
});

it("finds no place in a source of another text", () => {
  const find = latexLineFinder({
    before: "The weather in the mountains changed twice before noon, and ",
    marked: "front thread",
    after: " was the name of the boat that we never saw leave the harbour that day.",
  })!;
  assert.isNull(find(SOURCE));
});

it.effect("prefers the source nearest to the PDF, and searches up to the project only", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    yield* Effect.acquireUseRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "latex-source-"))),
      (home) =>
        Effect.promise(async () => {
          const project = NodePath.join(home, "paper");
          const write = async (file: string) => {
            await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
            await NodeFSP.writeFile(file, SOURCE);
          };
          await write(NodePath.join(home, "other", "words.tex"));
          await NodeFSP.mkdir(NodePath.join(project, "build"), { recursive: true });
          const search = (page = TABLE_PAGE) =>
            findLatexSource({
              path,
              startFolder: NodePath.join(project, "build"),
              projectRoot: project,
              homeDirectory: home,
              page,
              signal: new AbortController().signal,
            });
          assert.isNull(await search());
          await write(NodePath.join(project, "old", "draft", "words.tex"));
          await write(NodePath.join(project, "text", "words.tex"));
          assert.isNull(
            await search({ before: "", marked: "Top card", after: "" }),
            "The draft holds the same words",
          );
          assert.include(await search(), {
            path: NodePath.join(project, "text", "words.tex"),
            startLine: 6,
            text: String.raw`Top card, \textbf{front thread} & The first card of a tree, and its main thread.\\`,
          });
        }),
      (home) => Effect.promise(() => NodeFSP.rm(home, { recursive: true, force: true })),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
