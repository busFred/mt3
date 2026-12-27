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

/** One form per window at most, as each covers its window: opening one leaves the others alone. */
export const taskEditorRequestsAtom = Atom.make<ReadonlyArray<TaskEditorRequest>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-task-editor-requests"),
);

let nextRequestId = 0;

export function openTaskEditor(request: Omit<TaskEditorRequest, "id">): void {
  appAtomRegistry.update(taskEditorRequestsAtom, (open) => [
    ...open,
    { ...request, id: ++nextRequestId },
  ]);
}

export function closeTaskEditor(request: TaskEditorRequest): void {
  appAtomRegistry.update(taskEditorRequestsAtom, (open) =>
    open.filter((other) => other.id !== request.id),
  );
}
