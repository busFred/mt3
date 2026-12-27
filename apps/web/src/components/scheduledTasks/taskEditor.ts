import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";

/** What the form was opened for. The task stays as it was then; the form follows the live one. */
export interface TaskEditorRequest {
  readonly id: number;
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly projectId?: ProjectId | undefined;
}

export const taskEditorRequestAtom = Atom.make<TaskEditorRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-task-editor-request"),
);

let nextRequestId = 0;

export function openTaskEditor(request: Omit<TaskEditorRequest, "id">): void {
  appAtomRegistry.set(taskEditorRequestAtom, { ...request, id: ++nextRequestId });
}

export function closeTaskEditor(request: TaskEditorRequest): void {
  if (appAtomRegistry.get(taskEditorRequestAtom) === request) {
    appAtomRegistry.set(taskEditorRequestAtom, null);
  }
}
