import { useAtomValue } from "@effect/atom-react";
import type {
  DesktopComputerSetup,
  DesktopComputerSetupChange,
  DesktopComputerSetupResult,
} from "@t3tools/contracts/computerSetup";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { DoneIcon } from "~/components/ui/done-icon";
import { Spinner } from "~/components/ui/spinner";
import { requestConfirmDialog } from "~/confirmDialog";
import { WINSCP_URL } from "~/remoteFolder";

import { computerSetupAtom, type ComputerSetupState } from "../machines/computerSetup";
import { SetupHelp } from "../machines/SetupHelp";
import { useDesktopNetwork } from "../machines/useDesktopNetwork";
import { ButtonControl, SwitchControl } from "../ui/controls";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

/** What this computer needs once, each with a switch, a button or "Ready". */
export default function MachinesSetup() {
  return (
    <Page id="machines-setup">
      {window.desktopBridge?.getComputerSetup === undefined ? (
        <p className="mt-3 text-sm text-muted-foreground">
          <T>Open this page in T3 Code on that computer.</T>
        </p>
      ) : (
        <ThisComputer />
      )}
    </Page>
  );
}

function ThisComputer() {
  const found = useAtomValue(computerSetupAtom);
  const [changed, setChanged] = useState<ComputerSetupState | null>(null);
  const state = changed ?? found;
  if (state === "loading") return <Spinner className="mt-4" />;
  if (state === "failed")
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        <T>T3 Code could not read this computer's settings.</T>
      </p>
    );
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <T>
          <Var>{state.setup.systemName}</Var>. T3 Code checks what is already there. Each switch can
          be turned off again.
        </T>
      </p>
      <Section id="setup-rows" ofOneMachine>
        <Rows {...state} onChanged={setChanged} />
      </Section>
    </>
  );
}

type Step = DesktopComputerSetupChange["step"];

function useSetupChange(
  files: ComputerSetupState["files"],
  onChanged: (state: ComputerSetupState) => void,
) {
  const gt = useGT();
  const [busy, setBusy] = useState<Step | null>(null);
  const [problem, setProblem] = useState<{
    readonly step: Step;
    readonly outcome: DesktopComputerSetupResult["outcome"];
  } | null>(null);
  const change = async (input: DesktopComputerSetupChange) => {
    setBusy(input.step);
    setProblem(null);
    const bridge = window.desktopBridge;
    const result = await bridge?.changeComputerSetup?.(input).catch(() => undefined);
    const nextFiles =
      input.step === "gvfs" ? await bridge?.probeRemoteFileManager?.().catch(() => files) : files;
    setBusy(null);
    if (result !== undefined) onChanged({ setup: result.setup, files: nextFiles ?? files });
    const outcome = result?.outcome ?? "failed";
    if (outcome !== "done" && outcome !== "cancelled") setProblem({ step: input.step, outcome });
    return outcome === "done";
  };
  const problemOf = (step: Step) => {
    if (problem?.step !== step) return undefined;
    switch (problem.outcome) {
      case "not-allowed":
        return gt`This computer did not allow it. Nothing changed.`;
      case "install-failed":
        return gt`The system could not install what it needs. Check the internet connection and try again.`;
      case "unchecked":
        return gt`This computer did not say what is there now. Restart T3 Code and look here again.`;
      case "linger-left-on":
        return gt`The background service did not install, and your programs may still go on after you sign out. Run "loginctl disable-linger" in a terminal to end that.`;
      default:
        return gt`That did not work. The switch shows what is there now.`;
    }
  };
  return { busy, change, problemOf };
}

function Ready() {
  return (
    <span className="flex items-center gap-1.5 text-sm">
      <DoneIcon aria-hidden className="size-4" />
      <T>Ready</T>
    </span>
  );
}

function Rows({
  setup,
  files,
  onChanged,
}: ComputerSetupState & { readonly onChanged: (state: ComputerSetupState) => void }) {
  const gt = useGT();
  const { busy, change, problemOf } = useSetupChange(files, onChanged);
  const network = useDesktopNetwork();
  const isWindows = setup.system === "windows";
  const waits = (step: Step) => (busy === step ? <Spinner className="size-4" /> : null);
  const note = (step: Step) => {
    const text = problemOf(step);
    return text === undefined ? undefined : (
      <p role="alert" className="text-destructive">
        {text}
      </p>
    );
  };
  const isLinux = setup.system === "linux";
  const adds = setup.backgroundAdded;
  // The app's own server ends before the background service takes over, and the other way round.
  const switchBackground = async (on: boolean) => {
    const restarts = on ? setup.service === false : adds.includes("service");
    if (
      restarts &&
      (await requestConfirmDialog(
        on
          ? gt`Keep T3 Code running in the background?
T3 Code downloads its background service and restarts. Sessions that are working are interrupted.`
          : gt`Stop running T3 Code in the background?
T3 Code restarts. Sessions that are working are interrupted.`,
      )) !== true
    )
      return;
    await change({ step: "background", on });
  };
  const unknown = gt`T3 Code could not read what is there. Restart it and look here again.`;
  const firewallNote = (state: DesktopComputerSetup["firewall"]) =>
    state === "overruled"
      ? gt`Another rule or a policy on this computer still keeps other devices out. Turn this off and on again; if that does not help, look in Windows' firewall settings.`
      : state === "public"
        ? gt`Windows does not call this network private, so other devices stay out. Change that in Windows Settings, Network & internet.`
        : undefined;
  // Off is of interest only while the network may connect; a rule that is there always shows.
  const hasFirewall =
    setup.firewall !== null &&
    (network.state?.mode === "network-accessible" ||
      !["off", "before", "unknown"].includes(setup.firewall));
  const wasThere = setup.background === true && adds.length === 0;

  return (
    <>
      {files === "none" ? null : (
        <Row
          id="setup-open-folders"
          help={
            files === "needs-winscp" ? (
              gt`Needs the free program WinSCP. Not installed yet.`
            ) : files === "needs-gvfs" ? (
              <SetupHelp canAsk={setup.canAsk}>{gt`Needs the package gvfs-backends.`}</SetupHelp>
            ) : isWindows ? (
              gt`In WinSCP.`
            ) : (
              gt`In your normal file window.`
            )
          }
          note={note("gvfs")}
          control={
            files === "needs-winscp" ? (
              <ButtonControl
                onClick={() => void window.desktopBridge?.openExternal(WINSCP_URL)}
              >{gt`Get WinSCP`}</ButtonControl>
            ) : files === "needs-gvfs" ? (
              <>
                {waits("gvfs")}
                <ButtonControl
                  disabled={busy !== null || !setup.canAsk}
                  onClick={() => void change({ step: "gvfs" })}
                >
                  {gt`Install`}
                </ButtonControl>
              </>
            ) : (
              <Ready />
            )
          }
        />
      )}
      {setup.background === null ? null : (
        <Row
          id="setup-background"
          name={isLinux ? gt`Keep T3 Code running after you sign out` : undefined}
          help={
            setup.background === "unknown"
              ? unknown
              : wasThere
                ? gt`It was set up before, so T3 Code leaves it as it is.`
                : isLinux
                  ? gt`Also starts it when the computer starts.`
                  : gt`Agents go on when you close the window.`
          }
          note={note("background")}
          control={
            setup.background === "unknown" ? undefined : wasThere ? (
              <Ready />
            ) : (
              <>
                {waits("background")}
                <SwitchControl
                  checked={setup.background}
                  disabled={busy !== null}
                  onChange={(on) => void switchBackground(on)}
                />
              </>
            )
          }
        />
      )}
      {hasFirewall ? (
        <Row
          id="setup-firewall"
          help={
            setup.firewall === "unknown" ? (
              unknown
            ) : setup.firewall === "before" ? (
              gt`Windows' firewall already lets T3 Code through.`
            ) : (
              <SetupHelp canAsk>{gt`Opens Windows' firewall for T3 Code only.`}</SetupHelp>
            )
          }
          note={note("firewall") ?? firewallNote(setup.firewall)}
          control={
            setup.firewall === "unknown" ? undefined : setup.firewall === "before" ? (
              <Ready />
            ) : (
              <>
                {waits("firewall")}
                <SwitchControl
                  checked={setup.firewall !== "off"}
                  disabled={busy !== null}
                  onChange={(on) => void change({ step: "firewall", on })}
                />
              </>
            )
          }
        />
      ) : null}
      {setup.agentBrowser === null ? null : (
        <Row
          id="setup-agent-browser"
          help={
            setup.agentBrowser === "unknown" ? (
              unknown
            ) : setup.agentBrowser === "not-yet" ? (
              gt`The system files are there. T3 Code downloads the browser when an agent first needs it.`
            ) : setup.agentBrowser ? (
              gt`The hidden browser has all it needs.`
            ) : (
              <SetupHelp canAsk={setup.canAsk}>
                {gt`Some system files for the hidden browser are missing.`}
              </SetupHelp>
            )
          }
          note={note("agent-browser")}
          control={
            setup.agentBrowser === "unknown" ? undefined : setup.agentBrowser ? (
              <Ready />
            ) : (
              <>
                {waits("agent-browser")}
                <ButtonControl
                  disabled={busy !== null || !setup.canAsk}
                  onClick={() => void change({ step: "agent-browser" })}
                >
                  {gt`Install`}
                </ButtonControl>
              </>
            )
          }
        />
      )}
      {setup.sandbox === null ? null : (
        <Row
          id="setup-sandbox"
          help={
            setup.sandbox === "unknown" ? (
              unknown
            ) : (
              <SetupHelp canAsk={setup.canAsk}>
                {gt`Lets the app use the system's own protection. Counts from the next start.`}
              </SetupHelp>
            )
          }
          note={note("sandbox")}
          control={
            setup.sandbox === "unknown" ? undefined : (
              <>
                {waits("sandbox")}
                <SwitchControl
                  checked={setup.sandbox}
                  disabled={busy !== null || !setup.canAsk}
                  onChange={(on) => void change({ step: "sandbox", on })}
                />
              </>
            )
          }
        />
      )}
    </>
  );
}
