import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { createContext } from "react";

import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";

/** Cites a figure of a question card into its answer, and one of an update page as a quote of the page. */
export const CardCiteContext = createContext<
  ((citation: AssistantCitation, anchor: AssistantCitationSourceAnchor) => boolean) | null
>(null);

/** The agent's finished answer a figure stands in; null anywhere else. */
export const FigureAnswerContext = createContext<{
  readonly text: string;
  readonly runId: RunId | null;
} | null>(null);
