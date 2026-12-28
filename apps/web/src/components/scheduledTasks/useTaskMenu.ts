import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { readLocalApi } from "../../localApi";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useScheduledTaskActions } from "../settings/useScheduledTaskActions";
import { openTaskEditor } from "./taskEditor";

/** What a click and a right-click on a task's row do, wherever the row stands. */
export function useTaskMenu(environmentId: EnvironmentId, task: ScheduledTask) {
  const gt = useGT();
  const navigate = useNavigate();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const { busy, act } = useScheduledTaskActions(environmentId, task);
  const lastThreadId = task.lastThreadId ?? task.threadId;
  const edit = () => openTaskEditor({ environmentId, task });
  const openMenu = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const blocked = busy || !canOperate;
    const clicked = await readLocalApi()?.contextMenu.show(
      [
        ...(task.schedule.type === "webhook"
          ? []
          : [{ id: "run" as const, label: gt`Run now`, disabled: blocked }]),
        {
          id: "toggle",
          label: task.enabled
            ? gt({ context: "verb, pause the scheduled task" })`Pause`
            : gt({ context: "verb, resume the scheduled task" })`Resume`,
          disabled: blocked,
        },
        { id: "edit", label: gt({ context: "verb, edit the scheduled task" })`Edit…` },
        { id: "open", label: gt`Open last session`, disabled: lastThreadId === null },
        {
          id: "delete",
          label: gt({ context: "verb, delete the scheduled task" })`Delete…`,
          separatorBefore: true,
          destructive: true,
          disabled: blocked,
        },
      ],
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked === "edit") edit();
    else if (clicked === "open" && lastThreadId !== null) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, lastThreadId)),
      });
    } else if (clicked === "run" || clicked === "toggle" || clicked === "delete") {
      void act(clicked);
    }
  };
  return { edit, openMenu };
}
