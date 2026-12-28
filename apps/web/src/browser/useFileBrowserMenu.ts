import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { useGT, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { assetEnvironment } from "~/state/assets";
import { previewEnvironment } from "~/state/preview";
import { readPreparedConnection, useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import {
  browserIdOf,
  type BrowserMenuAction,
  fileBrowserMenuItems,
  readInstalledBrowsers,
} from "./browserMenu";
import { openFileInPreview } from "./openFileInPreview";
import { isPreviewAvailableFor } from "./previewRuntime";
import { useOpenFileInBrowser } from "./useOpenFileInBrowser";

/** The menu rows that open a file in a browser. The integrated one opens beside a thread. */
export function useFileBrowserMenu(
  environmentId: EnvironmentId | null,
  threadRef: ScopedThreadRef | null,
) {
  const m = useMessages();
  const gt = useGT();
  const openInBrowser = useOpenFileInBrowser(environmentId);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });

  const openIntegrated = async (cwd: string, path: string) => {
    const httpBaseUrl = threadRef && readPreparedConnection(threadRef.environmentId)?.httpBaseUrl;
    if (!threadRef || !httpBaseUrl) return;
    const result = await openFileInPreview({
      threadRef,
      filePath: resolveWorkspaceFilePath(path, cwd),
      workspaceRoot: cwd,
      httpBaseUrl,
      createAssetUrl,
      openPreview,
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Unable to open file in browser`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
      }),
    );
  };

  return {
    readItems: async (path: string): Promise<readonly ContextMenuItem<BrowserMenuAction>[]> =>
      openInBrowser === null
        ? []
        : fileBrowserMenuItems(
            m,
            path,
            threadRef !== null &&
              canOperatePreview &&
              isPreviewAvailableFor(threadRef.environmentId),
            await readInstalledBrowsers(),
          ),
    run: (action: BrowserMenuAction, cwd: string, path: string) =>
      action === "open-in:integrated"
        ? openIntegrated(cwd, path)
        : openInBrowser?.(cwd, path, browserIdOf(action)),
  };
}
