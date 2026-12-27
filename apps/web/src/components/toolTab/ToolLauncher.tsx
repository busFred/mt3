import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
} from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { orchestrationV2WorktreePending } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { useRouter } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  CalendarClockIcon,
  CheckIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PanelBottomIcon,
  TerminalSquareIcon,
} from "lucide-react";
import type { KeyboardEvent } from "react";

import { useBrowserDefaults } from "../../browser/browserDefaults";
import { isPreviewSupportedInRuntime } from "../../previewStateStore";
import {
  openDraftInPane,
  openInPane,
  openListTab,
  openMachineTerminal,
  openSideChatInPane,
  setThreadDrawerOpen,
} from "../../chatPaneActions";
import { chatTabKey, paneTabWindows, paneWindowId, type ToolTab } from "../../chatPaneLayout.logic";
import { useChatPaneStore } from "../../chatPaneStore";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useDiffPanelStore } from "../../diffPanelStore";
import { shortcutLabelForCommand } from "../../keybindings";
import { focusTerminal } from "../../lib/terminalFocus";
import { machineTerminalsRef } from "../../machineTerminals";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  withPullRequestUrlHost,
} from "../../rightPanelStore";
import { readLoadedDeviceState } from "../../state/device";
import {
  useEnvironmentSupportsServerBrowser,
  useQuietThreadProjection,
  useThreadCheckpointSummaries,
  useThreadHasSubagents,
} from "../../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironment,
  useIssuesSupported,
  usePullRequestsSupported,
} from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { chatGitStatusAtom, NO_CHAT_GIT_STATUS_ATOM, vcsEnvironment } from "../../state/vcs";
import {
  isDrawerTerminalShown,
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../../terminalUiStateStore";
import { textDirection } from "../../textDirection";
import { openDeviceSetupDialog } from "../chat/ChatOverlayHosts";
import { needsDeviceSetup } from "../chat/useRightPanelActions";
import { useSideChat } from "../chat/useSideChat";
import { recallCheckoutIsRepo } from "../ChatView.logic";
import { IssueGlyph } from "../issue/issuePresentation";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { threadPullRequestPanelTarget } from "../pullRequest/pullRequestDetail.logic";
import {
  RightPanelEmptyState,
  shouldOpenDefaultBrowserProfileFromMenuClick,
  type SurfaceAction,
  surfaceLauncherActions,
  type SurfaceLauncherProps,
  SurfaceMenuItem,
  surfaceShortcutActionForKey,
} from "../RightPanelTabs";
import {
  canStartTerminal,
  type TerminalMachine,
  useTerminalMachines,
  useTerminalStartLabel,
} from "../terminal/terminalMachines";
import { openTerminalIds } from "../terminal/threadDrawer";
import { useThreadTerminalActions } from "../terminal/useThreadTerminalActions";
import {
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import { toastManager } from "../ui/toast";
import { useMountedThreadChat } from "./threadToolHost";
import { ToolTabIcon, useToolTabTitle } from "./toolTabLabel";
import { useToolThread } from "./ToolTabView";
import { useAddBrowserTab } from "./useAddBrowserTab";

// Without a chat to open tools for, every tool is off and only "New chat" works.
const NO_THREAD = scopeThreadRef(EnvironmentId.make("none"), ThreadId.make("none"));

/** Tools in the order the menu lists them, after the chats. */
const MENU_ORDER = "NSFTBDPLMARIC";

/** What a group can open, for `owner`'s thread. Nothing here needs that thread's chat mounted. */
function useToolLauncher(paneId: number, owner: ScopedThreadRef | null) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const threadRef = owner ?? NO_THREAD;
  const { environmentId } = threadRef;
  const { shell, project, projectId, workspaceRoot, serverThreadRef, draftTarget } =
    useToolThread(threadRef);
  const serverRef = owner === null ? null : serverThreadRef;
  const chat = useMountedThreadChat(threadRef);
  const serverConfig = useEnvironment(environmentId)?.serverConfig ?? null;
  const canOperateThread = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const machines = useTerminalMachines(owner && { environmentId, project });
  const ownMachine = machines.find(
    (machine) =>
      canStartTerminal(machine) && (owner === null || machine.environmentId === environmentId),
  );
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const serverBrowser = useEnvironmentSupportsServerBrowser(environmentId);
  const addBrowser = useAddBrowserTab(threadRef);
  const terminalActions = useThreadTerminalActions(owner);
  const isRepo = useAtomValue(
    workspaceRoot === undefined
      ? NO_CHAT_GIT_STATUS_ATOM
      : chatGitStatusAtom(vcsEnvironment.status({ environmentId, input: { cwd: workspaceRoot } })),
    (status) => status?.isRepo,
  );
  const turnDiffs = useThreadCheckpointSummaries(serverRef);
  const hasSubagents = useThreadHasSubagents(serverRef);
  const runs = useQuietThreadProjection(serverRef)?.projection.runs;
  const pullRequests = visibleThreadPullRequests(shell?.pullRequests ?? []);
  const pullRequest =
    projectId === null
      ? null
      : threadPullRequestPanelTarget({
          projectId,
          pullRequests,
          linkedPullRequest: shell?.linkedPullRequest,
          branchPullRequest: shell?.branchPullRequest,
        });

  const isSubagent =
    shell?.lineage.relationshipToParent === "subagent" || (shell?.delegatedFrom ?? null) !== null;
  const sideChatSupported = serverConfig?.environment.capabilities.sideChats === true;
  const sideChatDisabledReason =
    owner === null
      ? gt`Open a chat first.`
      : shell?.lineage.sideChat === true
        ? gt`Side chats cannot start side chats.`
        : isSubagent
          ? gt`Subagent threads cannot start side chats.`
          : serverConfig === null
            ? gt`Side chats are not ready yet. Try again in a moment.`
            : !sideChatSupported
              ? gt`Update this environment's T3 Code server to use side chats.`
              : serverRef === null
                ? gt`Side chats start after the first message.`
                : orchestrationV2WorktreePending(shell?.worktreePath ?? null, runs ?? [])
                  ? gt`Available once the thread's worktree is set up.`
                  : null;
  const sideChat = useSideChat({
    threadRef:
      serverRef !== null && canOperateThread && sideChatDisabledReason === null ? serverRef : null,
    readSettings: () => {
      const draft = useComposerDraftStore.getState().getComposerDraft(draftTarget);
      const provider = draft?.activeProvider;
      return {
        runtimeMode: draft?.runtimeMode ?? shell!.runtimeMode,
        modelSelection:
          chat?.composerRef.current?.getSendContext().selectedModelSelection ??
          (provider ? draft?.modelSelectionByProvider[provider] : undefined) ??
          shell?.modelSelection,
      };
    },
    onError: (title) => {
      toastManager.add({ type: "error", title });
    },
  });

  const panels = () => useRightPanelStore.getState();
  const here = (run: () => void | PromiseLike<unknown>) => () => openInPane(paneId, threadRef, run);
  const openHere = here(() => {
    const launched = terminalActions.launchTerminal({
      place: (terminalId) => panels().openTerminal(threadRef, terminalId),
    });
    if (!launched) return;
    focusTerminal(threadRef, launched.terminalId);
    void launched.result;
  });
  const openTerminalOn = ({ environmentId, start, cwd }: TerminalMachine) => {
    if (start === "chat") openHere();
    else if (cwd !== null) openMachineTerminal(environmentId, { cwd }, paneId);
  };
  const launcher: SurfaceLauncherProps = {
    open: true,
    browserProfiles: useBrowserDefaults().profiles,
    onAddBrowser: here(() => addBrowser()),
    onAddBrowserInProfile: (profileId) =>
      openInPane(paneId, threadRef, () => addBrowser({ profileId })),
    onAddTerminal: () => {
      if (ownMachine) openTerminalOn(ownMachine);
    },
    onAddDiff: here(() => {
      useDiffPanelStore.getState().selectDefaultScope(threadRef);
      panels().open(threadRef, "diff");
    }),
    onAddFiles: here(() => panels().open(threadRef, "files")),
    onAddPullRequest: here(() => {
      if (pullRequest) panels().openPullRequest(threadRef, withPullRequestUrlHost(pullRequest));
    }),
    onAddPullRequests: here(() => panels().open(threadRef, "pull-requests")),
    onAddDevice: here(() => {
      // The setup dialog belongs to the chat; without one the device tab walks through it.
      if (
        chat !== null &&
        needsDeviceSetup(readLoadedDeviceState(environmentId), serverConfig?.settings ?? null)
      )
        openDeviceSetupDialog(scopedThreadKey(threadRef));
      else panels().open(threadRef, "device");
    }),
    onAddSubagents: here(() => panels().open(threadRef, "subagents")),
    onAddSideChat: () => {
      if (serverRef) void openSideChatInPane(serverRef, paneId, () => sideChat.open());
    },
    browserAvailable:
      owner !== null && canOperatePreview && (isPreviewSupportedInRuntime() || serverBrowser),
    terminalAvailable: ownMachine !== undefined,
    filesAvailable: project !== null,
    diffAvailable:
      project !== null &&
      ((isRepo ?? recallCheckoutIsRepo(environmentId, workspaceRoot ?? null) ?? true) ||
        (project.trackedFolders?.length ?? 0) > 0 ||
        turnDiffs.some((summary) => summary.repositories !== undefined)),
    pullRequestAvailable: serverConfig !== null && pullRequest !== null,
    pullRequestsAvailable:
      serverRef !== null &&
      ((serverConfig !== null && pullRequests.length > 0) || (shell?.issues?.length ?? 0) > 0),
    deviceAvailable: owner !== null,
    subagentsAvailable: hasSubagents,
    sideChatAvailable: sideChat.available,
    sideChatDisabledReason,
  };
  const newChat = {
    label: msg("New chat"),
    icon: MessagesSquareIcon,
    shortcut: "N",
    available: true,
    disabledReason: "",
    onClick: () => openDraftInPane(router, paneId, owner),
  };
  const lists = [
    {
      label: msg("Pull requests"),
      icon: PullRequestGlyph.pullRequest,
      shortcut: "R",
      available: usePullRequestsSupported(),
      disabledReason: gt`No machine is connected.`,
      onClick: () => void openListTab({ kind: "pull-request-list" }, paneId),
    },
    {
      label: msg("Issues"),
      icon: IssueGlyph.issue,
      shortcut: "I",
      available: useIssuesSupported(),
      disabledReason: gt`Update a machine's T3 Code server to browse issues.`,
      onClick: () => void openListTab({ kind: "issue-list" }, paneId),
    },
    {
      label: msg("Scheduled tasks"),
      icon: CalendarClockIcon,
      shortcut: "C",
      available: useConnectedEnvironmentIds().length > 0,
      disabledReason: gt`No machine is connected.`,
      onClick: () => void openListTab({ kind: "scheduled-task-list" }, paneId),
    },
  ];
  const actions = [newChat, ...surfaceLauncherActions(launcher, m), ...lists]
    .map((action) => (action.shortcut === "S" ? { ...action, icon: MessageSquareIcon } : action))
    .toSorted(
      (left, right) => MENU_ORDER.indexOf(left.shortcut) - MENU_ORDER.indexOf(right.shortcut),
    ) as ReadonlyArray<SurfaceAction>;
  return {
    launcher,
    actions,
    machines,
    openTerminalOn,
    drawerOwner: project !== null && canOperateTerminal ? owner : null,
  };
}

/** An empty group's body: the same list its `+` menu has. */
export function ToolLauncherBody({
  paneId,
  owner,
  open,
}: {
  paneId: number;
  owner: ScopedThreadRef | null;
  /** Whether the group has the focus, so it takes the letters. */
  open: boolean;
}) {
  const { launcher, actions } = useToolLauncher(paneId, owner);
  return <RightPanelEmptyState {...launcher} open={open} actions={actions} />;
}

const NO_SURFACES: ReadonlyArray<RightPanelSurface> = [];

/** A group's `+` menu, mounted while it is open: it reads much of the thread. */
export function ToolLauncherMenu({
  paneId,
  owner,
  onClose,
}: {
  paneId: number;
  owner: ScopedThreadRef | null;
  onClose: () => void;
}) {
  const m = useMessages();
  const { launcher, actions, machines, openTerminalOn, drawerOwner } = useToolLauncher(
    paneId,
    owner,
  );
  const surfaces = useRightPanelStore((state) =>
    owner ? selectThreadRightPanelState(state.byThreadKey, owner).surfaces : NO_SURFACES,
  );
  const layouts = useChatPaneStore((state) => state);
  const putAway =
    owner === null
      ? []
      : surfaces
          .filter((surface) => surface.kind !== "thread")
          .map((surface): ToolTab => ({ kind: "tool", threadRef: owner, surfaceId: surface.id }))
          .filter((tab) => paneTabWindows(layouts, tab).length === 0);
  const onKeyDownCapture = (event: KeyboardEvent) => {
    const action = surfaceShortcutActionForKey(actions, event.nativeEvent);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
    action.onClick();
  };
  return (
    <MenuPopup align="end" onKeyDownCapture={onKeyDownCapture}>
      {actions.map((action) => {
        const Icon = action.icon;
        const separator =
          action.shortcut === "F" || action.shortcut === "R" ? <MenuSeparator /> : null;
        if (action.shortcut === "B" && action.available) {
          return (
            <MenuSub key={action.shortcut}>
              <MenuSubTrigger
                className="[&>svg:last-child]:ms-0"
                aria-keyshortcuts={action.shortcut}
                onClick={(event) => {
                  const pointerType =
                    "pointerType" in event.nativeEvent &&
                    typeof event.nativeEvent.pointerType === "string"
                      ? event.nativeEvent.pointerType
                      : undefined;
                  if (!shouldOpenDefaultBrowserProfileFromMenuClick(pointerType)) return;
                  onClose();
                  action.onClick();
                }}
              >
                <Icon />
                {m(action.label)}
                <MenuShortcut>{action.shortcut}</MenuShortcut>
              </MenuSubTrigger>
              <MenuSubPopup className="max-w-56">
                {launcher.browserProfiles.map((profile) => (
                  <MenuItem
                    key={profile.id}
                    onClick={() => launcher.onAddBrowserInProfile(profile.id)}
                  >
                    <span className="min-w-0 truncate" dir={textDirection(profile.name)}>
                      {profile.name}
                    </span>
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          );
        }
        if (action.shortcut === "T" && machines.length > 0) {
          return (
            <MenuSub key={action.shortcut}>
              <MenuSubTrigger
                className="[&>svg:last-child]:ms-0"
                aria-keyshortcuts={action.shortcut}
                onClick={(event) => {
                  const pointerType =
                    "pointerType" in event.nativeEvent &&
                    typeof event.nativeEvent.pointerType === "string"
                      ? event.nativeEvent.pointerType
                      : undefined;
                  if (
                    !action.available ||
                    !shouldOpenDefaultBrowserProfileFromMenuClick(pointerType)
                  )
                    return;
                  onClose();
                  action.onClick();
                }}
              >
                <Icon />
                {m(action.label)}
                <MenuShortcut>{action.shortcut}</MenuShortcut>
              </MenuSubTrigger>
              <TerminalPlaces
                paneId={paneId}
                machines={machines}
                onOpen={openTerminalOn}
                drawerOwner={drawerOwner}
              />
            </MenuSub>
          );
        }
        return (
          <div key={action.shortcut}>
            {separator}
            <SurfaceMenuItem
              available={action.available}
              disabledReason={action.disabledReason}
              shortcut={action.shortcut}
              {...("onPreload" in action ? { onPreload: action.onPreload } : {})}
              onClick={action.onClick}
            >
              <Icon />
              {m(action.label)}
            </SurfaceMenuItem>
          </div>
        );
      })}
      {putAway.length > 0 ? <MenuSeparator /> : null}
      {putAway.map((tab) => (
        <PutAwayTool key={chatTabKey(tab)} tab={tab} paneId={paneId} />
      ))}
    </MenuPopup>
  );
}

/** Where a new terminal can be: a machine, one that still runs there, or the drawer. */
function TerminalPlaces({
  paneId,
  machines,
  onOpen,
  drawerOwner,
}: {
  paneId: number;
  machines: ReadonlyArray<TerminalMachine>;
  onOpen: (machine: TerminalMachine) => void;
  /** The chat whose drawer the last entry opens. */
  drawerOwner: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const router = useRouter();
  const startLabel = useTerminalStartLabel();
  const drawerShortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "terminal.toggle",
  );
  const drawerOpen = useTerminalUiStateStore((state) =>
    isDrawerTerminalShown(
      selectThreadTerminalUiState(state.terminalUiStateByThreadKey, drawerOwner),
    ),
  );
  return (
    <MenuSubPopup className="max-w-md">
      {machines.map((machine) => (
        <MenuItem
          key={machine.environmentId}
          disabled={!canStartTerminal(machine)}
          onClick={() => onOpen(machine)}
        >
          <EnvironmentMachineIcon aria-hidden kind={machine.kind} />
          <MenuItemLabel dir="auto">
            {machine.start === "chat" ? <b>{machine.label}</b> : machine.label}
          </MenuItemLabel>
          <MenuItemDetail>{startLabel(machine)}</MenuItemDetail>
        </MenuItem>
      ))}
      {machines.filter(canStartTerminal).map((machine) => (
        <RunningMachineTerminals key={machine.environmentId} machine={machine} paneId={paneId} />
      ))}
      <MenuSeparator />
      <MenuItem
        role="menuitemcheckbox"
        aria-checked={drawerOpen}
        disabled={drawerOwner === null}
        onClick={() => {
          if (drawerOwner)
            setThreadDrawerOpen(router, drawerOwner, paneWindowId(paneId), !drawerOpen);
        }}
      >
        <PanelBottomIcon />
        <MenuItemLabel>{gt`Drawer below the chat`}</MenuItemLabel>
        {drawerOpen ? <CheckIcon /> : null}
        {drawerShortcut ? <MenuShortcut>{drawerShortcut}</MenuShortcut> : null}
      </MenuItem>
    </MenuSubPopup>
  );
}

/**
 * Terminals without a chat that run on a machine and have no tab in this app: closed while the
 * machine was away, or open in the app on another computer.
 */
function RunningMachineTerminals({
  machine,
  paneId,
}: {
  machine: TerminalMachine;
  paneId: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadRef = machineTerminalsRef(machine.environmentId);
  const sessions = useKnownTerminalSessions(threadRef) ?? [];
  const open = new Set(openTerminalIds(threadRef));
  return sessions.flatMap(({ target: { terminalId }, state: { summary } }) =>
    summary === null || summary.status !== "running" || open.has(terminalId) ? (
      []
    ) : (
      <MenuItem
        key={terminalId}
        onClick={() =>
          openMachineTerminal(machine.environmentId, { cwd: summary.cwd, terminalId }, paneId)
        }
      >
        <TerminalSquareIcon />
        <MenuItemLabel dir="auto">
          {`${resolveTerminalSessionLabel(terminalId, summary, m)} · ${machine.label}`}
        </MenuItemLabel>
        <MenuItemDetail>{gt`still running`}</MenuItemDetail>
      </MenuItem>
    ),
  );
}

/** A tool the thread still has that no group shows. */
function PutAwayTool({ tab, paneId }: { tab: ToolTab; paneId: number }) {
  const title = useToolTabTitle(tab);
  return (
    <MenuItem
      onClick={() =>
        openInPane(paneId, tab.threadRef, () =>
          useRightPanelStore.getState().activateSurface(tab.threadRef, tab.surfaceId),
        )
      }
    >
      <ToolTabIcon tab={tab} />
      <span className="min-w-0 truncate">{title}</span>
    </MenuItem>
  );
}
