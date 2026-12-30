import { threadFollowsConnection } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { useGT } from "gt-react";

import { readThreadShells } from "../../state/entities";

const NAMED = 5;

/** The titles of the sessions at work with an account on one machine: they end when it goes away. */
export const workingSessions = (environmentId: EnvironmentId, instanceId: ProviderInstanceId) =>
  readThreadShells()
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId) === instanceId &&
        threadFollowsConnection(thread),
    )
    .map((thread) => thread.title);

/** A question that names the sessions it would stop, below its first sentence. */
export function askWithSessions(
  question: string,
  titles: ReadonlyArray<string>,
  gt: ReturnType<typeof useGT>,
): string {
  if (titles.length === 0) return question;
  const rest = titles.length - NAMED;
  return [
    // The dialog takes the first line that ends with a question mark as its title.
    question.replace("? ", "?\n"),
    "",
    titles.length === 1
      ? gt`This session is working and stops:`
      : gt`These sessions are working and stop:`,
    ...titles.slice(0, NAMED).map((title) => `• ${title}`),
    ...(rest > 0 ? [gt`and ${{ rest }} more`] : []),
  ].join("\n");
}
