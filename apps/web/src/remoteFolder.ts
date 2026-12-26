import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopRemoteFileManager } from "@t3tools/contracts/ipc";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { useRemoteOpenState } from "./remoteOpen";
import { useEnvironmentLabel } from "./state/environments";

const WINSCP_URL = "https://winscp.net/eng/download.php";
const WINDOWS_SSH_URL =
  "https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_install_firstuse";

const isWindowsPath = (path: string) => /^[A-Za-z]:[\\/]/.test(path);

// Asked once per page, as finding it starts a program; opening a folder looks again.
const remoteFileManagerAtom = Atom.make((get): DesktopRemoteFileManager => {
  window.desktopBridge?.probeRemoteFileManager?.().then(
    (fileManager) => get.setSelf(fileManager),
    () => undefined,
  );
  return "none";
}).pipe(Atom.keepAlive, Atom.withLabel("remote-file-manager"));

/**
 * Opens a folder of another machine in a file window on this computer. Null where nothing can:
 * for a folder that is here, in a browser, and on a computer without a file manager for it.
 */
export function useRemoteFolder(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const remote = useRemoteOpenState(environmentId);
  const label = useEnvironmentLabel(environmentId);
  const fileManager = useAtomValue(remoteFileManagerAtom);
  const refresh = useAtomRefresh(remoteFileManagerAtom);
  if (remote.mode !== "remote-links" || fileManager === "none") return null;
  const { host, username, port } = remote.host;
  const machine = label ?? host;
  const fail = (title: string, link?: { readonly label: string; readonly url: string }) => {
    toastManager.add({
      type: "error",
      title,
      ...(link
        ? {
            actionProps: {
              children: link.label,
              onClick: () => void window.desktopBridge?.openExternal(link.url),
            },
          }
        : {}),
    });
  };

  const open = async (path: string, isFile: boolean) => {
    const result = await window.desktopBridge
      ?.openRemoteFolder?.({
        host,
        ...(username === undefined ? {} : { username }),
        ...(port === undefined ? {} : { port }),
        path,
        isFile,
      })
      .catch(() => "failed" as const);
    switch (result) {
      case "opened":
        if (fileManager !== "ready") refresh();
        return;
      case "needs-winscp":
        void window.desktopBridge?.openExternal(WINSCP_URL);
        return;
      case "needs-gvfs":
        return fail(gt`Install the package gvfs-backends to open folders of other machines`);
      case "no-answer":
        return isWindowsPath(path)
          ? fail(
              gt`${{ machine }} does not answer over SSH. Its Windows needs the OpenSSH server.`,
              {
                label: gt`How to turn it on`,
                url: WINDOWS_SSH_URL,
              },
            )
          : fail(gt`${{ machine }} does not answer over SSH`);
      case "refused":
        return fail(gt`This folder's name or address cannot be passed to a file manager`);
      default:
        return fail(gt`Could not open the file manager`);
    }
  };
  return {
    open,
    /** What has to be installed first. */
    missing:
      fileManager === "needs-winscp"
        ? gt`Needs WinSCP`
        : fileManager === "needs-gvfs"
          ? gt`Needs gvfs-backends`
          : null,
  };
}
