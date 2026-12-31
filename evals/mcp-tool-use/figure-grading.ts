import { figureProblems, readFigure } from "@t3tools/shared/figure";
import * as Schema from "effect/Schema";

export const FiguresExpect = Schema.Struct({
  /** The kind of each figure in the final answer, in order; `waiting` for one that reads a file. */
  kinds: Schema.Array(Schema.String),
});

/** Reads the final answer's figures as the app does. `answer` is undefined when the turn never ended. */
export const gradeFigures = (
  expect: typeof FiguresExpect.Type | undefined,
  answer: string | undefined,
): Array<{ check: string; pass: boolean }> => {
  if (expect === undefined) return [];
  const kinds = [...(answer ?? "").matchAll(/^```figure\n([\s\S]*?)^```/gm)].map(
    ([, source]) => readFigure(source ?? "").kind,
  );
  const reasons = figureProblems(answer ?? "").map(({ reason }) => reason);
  return [
    {
      check: `figures [${expect.kinds.join(", ")}] (${kinds.join(", ")})`,
      pass: answer !== undefined && kinds.join() === expect.kinds.join(),
    },
    {
      check: `figures without problems${reasons.length ? `: ${reasons.join(" ")}` : ""}`,
      pass: answer !== undefined && reasons.length === 0,
    },
  ];
};
