import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopRemoteFileManager,
  DesktopRemoteFolderInput,
  DesktopRemoteFolderResult,
} from "@t3tools/contracts/ipc";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";

import { toastManager } from "./components/ui/toast";
import { isWindowsPlatform } from "./lib/utils";
import { useRemoteOpenState } from "./remoteOpen";
import { openComputerSetup } from "./settingsWindow/openComputerSetup";
import { useEnvironmentLabel } from "./state/environments";
import { filesystemEnvironment } from "./state/filesystem";
import { serverEnvironment } from "./state/server";
import { usePreparedConnection } from "./state/session";
import { useAtomCommand } from "./state/use-atom-command";

export const WINSCP_URL = "https://winscp.net/eng/download.php";

// Asked once per page, as finding it starts a program; opening a folder looks again.
const remoteFileManagerAtom = Atom.make((get): DesktopRemoteFileManager => {
  window.desktopBridge?.probeRemoteFileManager?.().then(
    (fileManager) => get.setSelf(fileManager),
    () => undefined,
  );
  return "none";
}).pipe(Atom.keepAlive, Atom.withLabel("remote-file-manager"));

type FolderPath = Pick<DesktopRemoteFolderInput, "path" | "isFile">;

/** What keeps T3 Code on the other machine from handing out the folder itself, or null. */
function useWebFolderObstacle(environmentId: EnvironmentId | null) {
  const target = Option.getOrNull(usePreparedConnection(environmentId))?.target._tag;
  const isServed = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.folderAddresses === true,
  );
  const mayChange = useAtomValue(
    filesystemEnvironment.createFolderAddress.permissionAtom(environmentId),
  );
  if (target === undefined) return "offline";
  if (target === "RelayConnectionTarget") return "relay";
  // SSH answers there. Its forward ends with the app, and another program could then get the key.
  if (target === "SshConnectionTarget") return "ssh";
  if (!isServed) return "old-version";
  return mayChange ? null : "no-right";
}

/**
 * Opens a folder of another machine in a file window on this computer. Null where nothing can:
 * for a folder that is here, in a browser, and on a computer without a file manager for it.
 */
export function useRemoteFolder(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const remote = useRemoteOpenState(environmentId);
  const label = useEnvironmentLabel(environmentId);
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  const obstacle = useWebFolderObstacle(environmentId);
  const createAddress = useAtomCommand(filesystemEnvironment.createFolderAddress, {
    reportFailure: false,
  });
  const fileManager = useAtomValue(remoteFileManagerAtom);
  const refresh = useAtomRefresh(remoteFileManagerAtom);
  if (environmentId === null || remote.mode === "local-exec" || fileManager === "none") return null;
  const ssh = remote.mode === "remote-links" ? remote.host : null;
  if (ssh === null && obstacle !== null) return null;
  const machine = label ?? ssh?.host ?? gt`The other machine`;
  const fail = (title: string) => {
    toastManager.add({ type: "error", title });
  };

  const readWebAddress = async (path: string) => {
    if (obstacle !== null || connection === null) return null;
    const answer = await createAddress({ environmentId, input: { path } });
    return answer._tag === "Success"
      ? resolveAssetUrl(connection.httpBaseUrl, answer.value.relativeUrl)
      : null;
  };
  const noAnswer = () => {
    switch (obstacle) {
      case "relay":
        return gt`${{ machine }} does not answer over SSH, which a connection through T3 Connect needs`;
      case "old-version":
        return gt`${{ machine }} does not answer over SSH. Update T3 Code there to open folders without it.`;
      case "no-right":
        return gt`${{ machine }} does not answer over SSH, and this connection may not change its files`;
      case null:
        return ssh === null
          ? gt`${{ machine }} does not give out this folder`
          : gt`${{ machine }} does not answer over SSH and does not give out this folder`;
      case "offline":
        return gt`${{ machine }} does not answer`;
      default:
        return gt`${{ machine }} does not answer over SSH`;
    }
  };

  const openAt = (input: Omit<DesktopRemoteFolderInput, "path" | "isFile">, folder: FolderPath) =>
    window.desktopBridge
      ?.openRemoteFolder?.({ ...input, ...folder })
      .catch(() => "failed" as const);

  const open = async (path: string, isFile: boolean) => {
    const folder = { path, isFile };
    let result: DesktopRemoteFolderResult | undefined = "no-answer";
    if (ssh !== null) {
      const { host, username, port } = ssh;
      const place = {
        host,
        ...(username === undefined ? {} : { username }),
        ...(port === undefined ? {} : { port }),
      };
      result = await openAt(obstacle === null ? { ...place, hasOtherWay: true } : place, folder);
    }
    // Asked for only now, so that a slow answer never holds up SSH and no key is made for nothing.
    if (result === "no-answer" || result === "refused") {
      const webAddress = await readWebAddress(path);
      if (webAddress !== null) result = await openAt({ webAddress }, folder);
    }
    switch (result) {
      case "opened":
        if (fileManager !== "ready") refresh();
        return;
      case "needs-winscp":
      case "needs-gvfs":
        return openComputerSetup("setup-open-folders");
      case "no-answer":
        return fail(noAnswer());
      case "refused":
        return fail(gt`This folder's name or address cannot be passed to a file manager`);
      default:
        return fail(gt`Could not open the file manager`);
    }
  };
  return {
    open,
    /** The program that opens it. On Windows the desktop app is only ever ready with WinSCP. */
    name:
      fileManager === "ready" && isWindowsPlatform(navigator.platform)
        ? "WinSCP"
        : gt`File manager`,
    /** What has to be installed first. */
    missing:
      fileManager === "needs-winscp"
        ? gt`Needs WinSCP`
        : fileManager === "needs-gvfs"
          ? gt`Needs gvfs-backends`
          : null,
  };
}
