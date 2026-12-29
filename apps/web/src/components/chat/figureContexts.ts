import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { createContext } from "react";

import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";

/** Cites into the answer of the question card a figure stands on, instead of into the message box. */
export const CardCiteContext = createContext<
  ((citation: AssistantCitation, anchor: AssistantCitationSourceAnchor) => boolean) | null
>(null);

/** The agent's finished answer a figure stands in; null anywhere else. */
export const FigureAnswerContext = createContext<{
  readonly text: string;
  readonly runId: RunId | null;
} | null>(null);
