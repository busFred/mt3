import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg } from "gt-react";

import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { waitingForStepsLabel } from "./sidebar/updateEverything.logic";
import { setUpdateEverythingRun } from "./sidebar/updateEverythingRun";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** The servers that stop with this app. A background service goes on without it. */
function serversOfThisApp(): ReadonlyArray<EnvironmentId> {
  return [...appAtomRegistry.get(environmentPresentations.presentationsAtom)].flatMap(
    ([environmentId, { entry, serverConfig }]) =>
      (entry.target._tag === "PrimaryConnectionTarget" ||
        isDesktopLocalConnectionTarget(entry.target)) &&
      serverConfig?.environment.capabilities.serverSelfUpdate === "desktop-managed"
        ? [environmentId]
        : [],
  );
}

/** Before this app restarts for its update: its agents finish their step, or the user skips that. */
export async function waitForStepsOfThisApp(): Promise<void> {
  const environmentIds = serversOfThisApp();
  if (environmentIds.length === 0) return;
  const m = await getMessages();
  const waiting = new Map<EnvironmentId, number>();
  let toastId: ReturnType<typeof toastManager.add> | null = null;
  const show = () => {
    const sessions = [...waiting.values()].reduce((sum, count) => sum + count, 0);
    if (sessions === 0) return;
    setUpdateEverythingRun((run) => run && { ...run, waitsForSessions: sessions });
    const toast = stackedThreadToast({
      type: "loading",
      title: waitingForStepsLabel(sessions, m),
      timeout: 0,
      actionProps: {
        children: m(msg("Update now")),
        onClick: () => {
          for (const environmentId of environmentIds) {
            void runAtomCommand(appAtomRegistry, serverEnvironment.updateServerNow, {
              environmentId,
              input: {},
            });
          }
        },
      },
      data: { hideCopyButton: true, actionVariant: "outline" },
    });
    if (toastId === null) toastId = toastManager.add(toast);
    else toastManager.update(toastId, toast);
  };
  await Promise.all(
    environmentIds.map((environmentId) =>
      runAtomCommand(appAtomRegistry, serverEnvironment.waitForSteps, {
        environmentId,
        onWaiting: (sessions) => {
          waiting.set(environmentId, sessions);
          show();
        },
      }),
    ),
  );
  setUpdateEverythingRun((run) => run && { ...run, waitsForSessions: 0 });
  if (toastId !== null) toastManager.close(toastId);
}
