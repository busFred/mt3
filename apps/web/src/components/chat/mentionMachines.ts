import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";

import { environmentPresentations } from "../../state/presentation";
import { foldName, projectCopyOn } from "../../workspaces/sameProject";

export interface MentionMachine {
  readonly environmentId: EnvironmentId;
  /** How `@:file{…}` names it: its label without braces, and unlike every other machine's. */
  readonly name: string;
  readonly kind: EnvironmentMachineKind;
  readonly connected: boolean;
  /** The chat's project there. Null when that machine does not have it. */
  readonly cwd: string | null;
}

const NO_PRESENTATIONS_ATOM = Atom.make<
  Atom.Type<typeof environmentPresentations.presentationsAtom>
>(new Map());

/** The machines whose files the `@` menu can search, the chat's own first. Empty while it is closed. */
export function useMentionMachines(input: {
  readonly isOpen: boolean;
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string | null;
  readonly project: EnvironmentProject | undefined;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ReadonlyArray<MentionMachine> {
  const { environmentId, gitCwd, project, projects } = input;
  const presentations = useAtomValue(
    input.isOpen ? environmentPresentations.presentationsAtom : NO_PRESENTATIONS_ATOM,
  );
  const isHere = (id: EnvironmentId) => Number(id === environmentId);
  const taken = new Set<string>();
  return [...presentations]
    .toSorted(
      ([leftId, left], [rightId, right]) =>
        isHere(rightId) - isHere(leftId) ||
        left.entry.target.label.localeCompare(right.entry.target.label),
    )
    .map(([id, { connection, entry, serverConfig }]) => {
      const label = entry.target.label.replaceAll(/[{}@\s]+/gu, " ").trim();
      let name = label;
      for (let copy = 2; taken.has(foldName(name)); copy += 1) name = `${label} (${copy})`;
      taken.add(foldName(name));
      return {
        environmentId: id,
        name,
        kind: resolveEnvironmentMachineKind(serverConfig),
        connected: connection.phase === "connected",
        cwd:
          id === environmentId
            ? gitCwd
            : ((project && projectCopyOn(projects, project, id)?.workspaceRoot) ?? null),
      };
    });
}
