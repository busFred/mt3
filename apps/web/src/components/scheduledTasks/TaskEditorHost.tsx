import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense } from "react";

import { DialogWindow } from "../DialogWindow";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { closeTaskEditor, type TaskEditorRequest, taskEditorRequestsAtom } from "./taskEditor";

// The form belongs to the settings page, which is not part of the first download.
const TaskEditorDialog = lazy(() =>
  import("../settings/ScheduledTasksSettings").then((module) => ({
    default: module.ScheduledTaskEditorDialog,
  })),
);

const ALL_PLACES = {};
const keepScope = () => {};

/**
 * The form of the settings page, over the window it was asked for in. It hangs on no row or tab: these
 * come and go with a machine's connection, and what was typed would go with them.
 */
export function TaskEditorHost() {
  return useAtomValue(taskEditorRequestsAtom).map((request) => (
    <TaskEditor key={request.id} request={request} />
  ));
}

function TaskEditor({ request }: { readonly request: TaskEditorRequest }) {
  const { environmentId, task, projectId } = request;
  const close = () => closeTaskEditor(request);
  return (
    <DialogWindow onWindowClosed={close}>
      <SettingsScopeProvider search={ALL_PLACES} onChange={keepScope}>
        <Suspense fallback={null}>
          <TaskEditorDialog
            initialEnvironmentId={environmentId}
            task={task}
            template={projectId === undefined ? undefined : { projectId }}
            onClose={close}
          />
        </Suspense>
      </SettingsScopeProvider>
    </DialogWindow>
  );
}
