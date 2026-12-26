import type { DesktopComputerSetup } from "@t3tools/contracts/computerSetup";
import type { DesktopRemoteFileManager } from "@t3tools/contracts/ipc";
import * as Atom from "effect/reactivity/Atom";

export interface ComputerSetupState {
  readonly setup: DesktopComputerSetup;
  readonly files: DesktopRemoteFileManager;
}

/** Read from the system whenever the page opens; a change on it brings what is there afterwards. */
export const computerSetupAtom = Atom.make((get): ComputerSetupState | "loading" | "failed" => {
  const bridge = window.desktopBridge;
  Promise.all([bridge?.getComputerSetup?.(), bridge?.probeRemoteFileManager?.()]).then(
    ([setup, files]) => get.setSelf(setup ? { setup, files: files ?? "none" } : "failed"),
    () => get.setSelf("failed"),
  );
  return "loading";
}).pipe(Atom.withLabel("machines:computer-setup"));
