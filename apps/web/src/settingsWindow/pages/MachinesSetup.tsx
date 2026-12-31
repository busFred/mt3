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

/** The program our firewall rule is for, or null without one. */
const firewallRuleFor = ({ firewall, server }: DesktopComputerSetup) => {
  switch (firewall) {
    case "on":
    case "overruled":
    case "public":
      return server;
    case "for-app":
      return "app";
    case "for-service":
      return "service";
    case "for-other":
      return "other";
    default:
      return null;
  }
};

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
  const adds = setup.added;
  const hasNetwork = network.state?.mode === "network-accessible";
  // The app's own server ends before the background service takes over, and the other way round.
  const switchBackground = async (on: boolean) => {
    const restarts = on
      ? setup.service === false
      : adds.includes("service") && setup.server === "service";
    if (!restarts) return void (await change({ step: "background", on }));
    const lines = [
      on
        ? gt`Keep T3 Code running in the background?
T3 Code downloads its background service and restarts. Sessions that are working are interrupted.`
        : gt`Stop running T3 Code in the background?
T3 Code restarts. Sessions that are working are interrupted.`,
    ];
    if (on && setup.serviceNetwork !== null && setup.serviceNetwork !== hasNetwork)
      lines.push(
        setup.serviceNetwork
          ? gt`The service has settings of its own, and with them other devices in your network can connect. Look under Network afterwards.`
          : gt`The service has settings of its own, and with them other devices in your network can no longer connect. Look under Network afterwards.`,
      );
    const madeFor = firewallRuleFor(setup);
    if (madeFor !== null && madeFor !== (on ? "service" : "app"))
      lines.push(
        gt`Windows' firewall lets in one program only. Afterwards, turn "Let phones and other devices in my network connect" off and on again here.`,
      );
    if ((await requestConfirmDialog(lines.join("\n"))) === true)
      await change({ step: "background", on });
  };
  const unknown = gt`T3 Code could not read what is there. Restart it and look here again.`;
  const firewallNote = (state: DesktopComputerSetup["firewall"]) =>
    state === "overruled"
      ? gt`Another rule or a policy on this computer still keeps other devices out. Turn this off and on again; if that does not help, look in Windows' firewall settings.`
      : state === "public"
        ? gt`Windows does not call this network private, so other devices stay out. Change that in Windows Settings, Network & internet.`
        : state === "for-app"
          ? gt`This rule is for the app itself, not for the background service that runs now. Turn it off and on again.`
          : state === "for-service"
            ? gt`This rule is for the background service, not for the app's own server that runs now. Turn it off and on again.`
            : state === "for-other"
              ? gt`This rule is for a program that does not run now, such as an older copy of T3 Code. Turn it off and on again.`
              : undefined;
  // Off is of interest only while the network may connect; a rule that is there always shows.
  const hasFirewall =
    setup.firewall !== null &&
    (hasNetwork || !["off", "before", "unknown"].includes(setup.firewall));
  const wasThere =
    setup.background === true && !adds.includes("service") && !adds.includes("linger");
  // Set up, and the app runs without it, as after "Use the app's own server this time".
  const isUnused = setup.background === true && setup.server !== "service";
  const hadSandbox = setup.sandbox === true && !adds.includes("sandbox");

  return (
    <>
      {files === "none" ? null : (
        <Row
          id="setup-open-folders"
          status={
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
      {setup.signIn === null ? null : (
        <Row
          id="setup-sign-in"
          status={
            setup.signIn === "unknown"
              ? unknown
              : setup.hasTray
                ? gt`It starts in the tray, without a window. Turning this on also keeps T3 Code in the tray when you close its window.`
                : gt`This desktop shows no tray icons, so T3 Code starts with its window.`
          }
          note={note("signIn")}
          control={
            setup.signIn === "unknown" ? undefined : (
              <>
                {waits("signIn")}
                <SwitchControl
                  checked={setup.signIn}
                  disabled={busy !== null}
                  onChange={(on) => void change({ step: "signIn", on })}
                />
              </>
            )
          }
        />
      )}
      {setup.background === null ? null : (
        <Row
          id="setup-background"
          name={isLinux ? gt`Keep T3 Code running after you sign out` : undefined}
          status={
            setup.background === "unknown"
              ? unknown
              : busy === "background" && setup.background === false && setup.service === false
                ? gt`Downloading the background service. T3 Code restarts when it is ready.`
                : isUnused
                  ? setup.server === "app"
                    ? gt`It is set up but not in use: T3 Code runs its own server this time. Restart T3 Code to use it.`
                    : gt`It is set up but not in use: T3 Code is connected to another server.`
                  : wasThere
                    ? gt`It was set up before, so T3 Code leaves it as it is.`
                    : isLinux
                      ? gt`Also starts it when the computer starts.`
                      : gt`Agents go on when you close the window.`
          }
          note={note("background")}
          control={
            setup.background === "unknown" ? undefined : wasThere ? (
              isUnused ? undefined : (
                <Ready />
              )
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
          status={
            setup.firewall === "unknown" ? (
              unknown
            ) : setup.firewall === "before" ? (
              gt`Windows' firewall already lets T3 Code through.`
            ) : (
              <SetupHelp canAsk>
                {gt`Opens Windows' firewall for T3 Code only. Windows' question comes a few seconds after the click and names Windows PowerShell, which does it for T3 Code.`}
              </SetupHelp>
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
          status={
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
          status={
            setup.sandbox === "unknown" ? (
              unknown
            ) : hadSandbox ? (
              gt`It was set up before, so T3 Code leaves it as it is.`
            ) : (
              <SetupHelp canAsk={setup.canAsk}>
                {gt`Lets the app use the system's own protection. Counts from the next start.`}
              </SetupHelp>
            )
          }
          note={note("sandbox")}
          control={
            setup.sandbox === "unknown" ? undefined : hadSandbox ? (
              <Ready />
            ) : (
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
