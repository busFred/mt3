import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";

import { useFileUrl } from "~/components/files/useFileUrl";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import { openInOwnBrowser } from "./browserMenu";

/**
 * Opens a file of any machine in a browser of this computer; null when the connection cannot read
 * files. The address starts with the one this connection itself uses, so it needs no port forward.
 */
export function useOpenFileInBrowser(environmentId: EnvironmentId | null) {
  const m = useMessages();
  const gt = useGT();
  const fileUrl = useFileUrl(environmentId);
  if (fileUrl === null) return null;
  return async (cwd: string, filePath: string | Promise<string>, browserId: string | null) => {
    try {
      const path = await filePath;
      // Only a path inside the folder also serves the page's own pictures, styles and scripts.
      const inFolder = mediaFileReference(path, cwd).relativePath ?? path;
      await openInOwnBrowser(m, await fileUrl(cwd, inFolder, "view"), browserId);
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to open file in browser`,
          description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
        }),
      );
    }
  };
}
