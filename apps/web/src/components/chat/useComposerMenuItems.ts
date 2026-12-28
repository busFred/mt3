import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { msg, useGT, useMessages } from "gt-react";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
} from "@t3tools/client-runtime/thread-pull-requests";
import {
  matchComposerEnvironmentItems,
  matchComposerProjectItems,
  matchComposerThreadItems,
} from "@t3tools/client-runtime/composerThreadItems";
import {
  composerSearchQuery,
  settleComposerSearch,
} from "@t3tools/client-runtime/composer-editor/trigger-continuation";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PullRequestListInput } from "@t3tools/contracts/pullRequest";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  composerPullRequestsFromLinks,
  filterComposerPullRequestMatches,
  withLinkedComposerPullRequestsFirst,
} from "@t3tools/shared/composerPullRequestMatches";
import type { ComposerContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { parseMentionFilter, type MentionKind } from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { matchesPullRequestQuery } from "@t3tools/shared/pullRequestComposerTrigger";

import type { ComposerTrigger } from "../../composer-logic";
import type { DraftId } from "../../composerDraftStore";
import { basenameOfPath } from "../../pierre-icons";
import {
  dedupeSlashMenuItems,
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
} from "@t3tools/client-runtime/providerSkills";
import { searchProviderSkills } from "../../providerSkillSearch";
import { useProjects, useVisibleThreadShells } from "~/state/entities";
import { useEnvironmentIdentities, useEnvironmentMachines } from "~/state/environments";
import { offersLinkedEnvironmentsAtom } from "~/state/peerLinks";
import {
  pullRequestEnvironment,
  usePullRequestList,
  type EnvironmentQueryTarget,
} from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";
import { useComposerPathSearch, useDebouncedValue, useThreadSearch } from "~/state/queries";
import { rankPullRequestMatches } from "../pullRequest/pullRequestList.logic";
import type { ComposerCommandItem } from "./ComposerCommandMenu";
import { hasMentionableModels, matchComposerModelItems } from "./composerModelMentions";
import { MENTION_KIND_LABELS, type MentionFilterRowModel } from "./MentionFilterRow";
import { useMentionMachines } from "./mentionMachines";
import type { ModelEsque } from "./providerIconUtils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "./composerSlashCommandSearch";
import { threadOpens } from "~/state/threadOpens";
import { foldName } from "~/workspaces/sameProject";
import { useWorkspaceMentions } from "~/workspaces/useWorkspaceMentions";

const COMPOSER_PULL_REQUEST_LIST_LIMIT = 99;
const COMPOSER_PULL_REQUEST_RESULT_LIMIT = 12;
// React Compiler will not cache `items` around inline gt`` calls, which re-rendered every row per keypress.
const MODEL_COMMAND_DESCRIPTION = msg("Switch response model for this thread");
const SECRET_COMMAND_DESCRIPTION = msg("Add a key or password, kept out of chat");
const SIDE_COMMAND_DESCRIPTION = msg("Ask a side question in a new side chat");
const BTW_COMMAND_DESCRIPTION = msg("Same as /side");
const FORK_COMMAND_DESCRIPTION = msg("Fork from the last response");
const CLEAR_COMMAND_DESCRIPTION = msg("Start a fresh session; earlier messages stay visible");
const WRAPPED_COMMAND_DESCRIPTION = msg("Open your T3 Code Wrapped 2026");
const ELSEWHERE_FILTER_LABEL = msg("Files on another machine");
const ELSEWHERE_FILTER_DESCRIPTION = msg("type its name");
const ELSEWHERE_FILTER_HINT = msg({ context: "typed filter with a placeholder" })`@:file{machine}`;
const HERE_DESCRIPTION = msg("this chat's machine");
const OFFLINE_DESCRIPTION = msg("not connected");
const MISSING_DESCRIPTION = msg("project not there");
const EMPTY_PULL_REQUEST_LIST_TARGETS: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>> =
  [];

export interface MentionablePicture {
  readonly reference: ComposerContextReference;
  /** Missing on a picture that carries none, such as a SnapShot. */
  readonly number: number | undefined;
  readonly fileName: string;
  readonly file: File | null;
  readonly previewUrl: string;
}

/** By number, description or file name. The picture of a typed number comes first. */
function matchPictures(pictures: ReadonlyArray<MentionablePicture>, query: string) {
  const sought = query.trim().toLowerCase();
  const texts = ({ number, reference, fileName }: MentionablePicture) =>
    `picture ${number ?? ""} ${reference.label} ${fileName}`.toLowerCase();
  return pictures
    .filter((picture) => texts(picture).includes(sought))
    .toSorted(
      (left, right) =>
        Number(String(right.number) === sought) - Number(String(left.number) === sought) ||
        (left.number ?? Infinity) - (right.number ?? Infinity) ||
        0,
    );
}

/** Builds the @, /, $ and # suggestion lists, running the searches each trigger needs. */
export function useComposerMenuItems({
  composerTrigger,
  environmentId,
  linkedEnvironments,
  gitCwd,
  activeThreadId,
  activeProjectId,
  pullRequestProjectId,
  pullRequestRepository,
  threadPullRequests,
  sideChatAvailable,
  sideChatDisabledReason,
  freshSessionAvailable,
  forkAvailable,
  secretAvailable,
  compactSlashCommandAvailable,
  slashCommandAtPromptStart,
  selectedProvider,
  selectedProviderSkills,
  selectedProviderSlashCommands,
  showSkillsInSlashMenu,
  workspaceSkillsScanning,
  questionAttachmentTarget,
  answersQuestion,
  pictures,
  modelMentions,
}: {
  readonly composerTrigger: ComposerTrigger | null;
  readonly environmentId: EnvironmentId;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
  readonly gitCwd: string | null;
  readonly activeThreadId: ThreadId | null;
  readonly activeProjectId: ProjectId | null;
  readonly pullRequestProjectId: ProjectId | null;
  readonly pullRequestRepository: string | null;
  readonly threadPullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  readonly sideChatAvailable: boolean;
  readonly sideChatDisabledReason: string | null;
  readonly freshSessionAvailable: boolean;
  readonly forkAvailable: boolean;
  readonly secretAvailable: boolean;
  readonly compactSlashCommandAvailable: boolean;
  readonly slashCommandAtPromptStart: boolean;
  readonly selectedProvider: ProviderDriverKind;
  readonly selectedProviderSkills: ServerProvider["skills"];
  readonly selectedProviderSlashCommands: ServerProvider["slashCommands"];
  readonly showSkillsInSlashMenu: boolean;
  readonly workspaceSkillsScanning: boolean;
  readonly questionAttachmentTarget: DraftId | null;
  readonly answersQuestion: boolean;
  readonly pictures: ReadonlyArray<MentionablePicture>;
  readonly modelMentions: {
    readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
    readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  };
}) {
  const gt = useGT();
  const messages = useMessages();
  // Thread mentions rank by recency as of when the composer mounted.
  const [now] = useState(() => Date.now());
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const mentionFilter = parseMentionFilter(
    composerTrigger?.kind === "path" ? composerTrigger.query : "",
  );
  const pathTriggerQuery =
    composerTrigger?.kind === "path"
      ? parseMentionFilter(composerSearchQuery(composerTrigger)).query
      : "";
  const pullRequestTriggerQuery =
    composerTrigger?.kind === "pull-request" ? composerTrigger.query : "";
  const pullRequestTextQuery =
    composerTriggerKind === "pull-request" &&
    pullRequestTriggerQuery.length > 0 &&
    !/^\d+$/u.test(pullRequestTriggerQuery)
      ? pullRequestTriggerQuery
      : null;
  const debouncedPullRequestTextQuery = useDebouncedValue(pullRequestTextQuery, 180);
  const settledPullRequestTextQuery =
    pullRequestTextQuery === debouncedPullRequestTextQuery ? pullRequestTextQuery : null;
  const isPathTrigger = composerTriggerKind === "path";
  const isFiltered = mentionFilter.kind !== null;
  const searches = (kind: MentionKind) =>
    isPathTrigger &&
    mentionFilter.stage === "search" &&
    (mentionFilter.kind === null || mentionFilter.kind === kind);
  const environmentThreadShells = useVisibleThreadShells(isPathTrigger);
  const projects = useProjects();
  const knownMachines = useMentionMachines({
    isOpen: isPathTrigger,
    environmentId,
    gitCwd,
    projects,
    project: projects.find(
      (project) => project.environmentId === environmentId && project.id === activeProjectId,
    ),
  });
  // An answer to an agent's question carries no files of other machines.
  const mentionMachines = answersQuestion ? [] : knownMachines;
  const offersMentionMachines = gitCwd !== null && mentionMachines.length > 1;
  const namedMachine = mentionFilter.machine;
  const mentionMachine =
    namedMachine === null
      ? undefined
      : mentionMachines.find(({ name }) => foldName(name) === foldName(namedMachine));
  const isFileSearchElsewhere =
    namedMachine !== null && mentionMachine?.environmentId !== environmentId;
  const fileEnvironmentId = isFileSearchElsewhere
    ? (mentionMachine?.environmentId ?? null)
    : environmentId;
  const fileCwd = !isFileSearchElsewhere
    ? gitCwd
    : mentionMachine?.connected
      ? mentionMachine.cwd
      : null;
  // Mounts older settled threads matching the mention, here and on linked machines, which shells
  // may leave out.
  const { isPending: isThreadSearchPending } = useThreadSearch(
    searches("session") ? [environmentId, ...linkedEnvironments.keys()] : [],
    pathTriggerQuery,
    { titlesOnly: true },
  );
  // The user's machines feed `@` machine matches; the catalog summary is cheap and stable.
  const environmentIdentities = useEnvironmentIdentities();
  const environmentMachines = useEnvironmentMachines();
  const offersMachines = useAtomValue(offersLinkedEnvironmentsAtom(environmentId));
  const mentions = useWorkspaceMentions({
    environmentId,
    gitCwd,
    query: !isPathTrigger
      ? null
      : searches("file") && !isFileSearchElsewhere
        ? pathTriggerQuery
        : "",
    threads: environmentThreadShells,
    projects,
    canAddProjects: !answersQuestion,
  });
  const workspaceEntries = useComposerPathSearch(
    {
      environmentId: fileEnvironmentId,
      cwd: searches("file") ? fileCwd : null,
      query: searches("file") ? pathTriggerQuery : null,
    },
    messages,
  );

  const pullRequestListTargets =
    composerTriggerKind !== "pull-request" ||
    pullRequestProjectId === null ||
    (pullRequestTextQuery !== null && settledPullRequestTextQuery === null)
      ? EMPTY_PULL_REQUEST_LIST_TARGETS
      : [
          {
            environmentId,
            input: {
              state: "all" as const,
              projectId: pullRequestProjectId,
              limit: COMPOSER_PULL_REQUEST_LIST_LIMIT,
              ...(settledPullRequestTextQuery === null
                ? {}
                : { query: settledPullRequestTextQuery }),
            },
          },
        ];
  const pullRequestLookup = usePullRequestList(pullRequestListTargets);
  const pullRequestTriggerNumber = (() => {
    if (composerTrigger?.kind !== "pull-request" || composerTrigger.query.length === 0) {
      return null;
    }
    const number = Number(composerTrigger.query);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  })();
  const debouncedPullRequestNumber = useDebouncedValue(pullRequestTriggerNumber, 180);
  const settledPullRequestNumber =
    pullRequestTriggerNumber === debouncedPullRequestNumber ? pullRequestTriggerNumber : null;
  const recentHasExactPullRequest =
    settledPullRequestNumber !== null &&
    pullRequestLookup.data?.entries.some(
      (entry) =>
        entry.projectId === pullRequestProjectId &&
        entry.repository.trim().toLowerCase() === pullRequestRepository?.trim().toLowerCase() &&
        entry.number === settledPullRequestNumber,
    ) === true;
  const exactPullRequestLookup = useEnvironmentQuery(
    settledPullRequestNumber === null ||
      pullRequestProjectId === null ||
      pullRequestRepository === null ||
      recentHasExactPullRequest
      ? null
      : pullRequestEnvironment.detail({
          environmentId,
          input: {
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            number: settledPullRequestNumber,
          },
        }),
  );

  const linkedPullRequests =
    pullRequestProjectId === null
      ? []
      : composerPullRequestsFromLinks(threadPullRequests ?? [], pullRequestProjectId);

  const mentionableEnvironments = environmentIdentities.map((identity) => ({
    ...identity,
    machine: environmentMachines.get(identity.environmentId) ?? ("server" as const),
  }));

  const mentionKinds: ReadonlyArray<MentionKind> = [
    ...(gitCwd === null ? [] : (["file"] as const)),
    "session",
    "project",
    ...(hasMentionableModels(modelMentions) ? (["model"] as const) : []),
  ];
  const mentionFilterRow: MentionFilterRowModel | null = isPathTrigger
    ? {
        filter: mentionFilter,
        kinds: mentionKinds,
        environmentId,
        machines: offersMentionMachines ? mentionMachines : [],
        machine: mentionMachine,
      }
    : null;

  const results = ((): ComposerCommandItem[] => {
    if (!composerTrigger) return [];
    if (composerTrigger.kind === "path") {
      if (mentionFilter.stage === "machines") {
        return mentionMachines
          .filter(({ name }) => foldName(name).includes(foldName(mentionFilter.query)))
          .map((machine) => ({
            id: `filter:machine:${machine.environmentId}`,
            type: "filter",
            query: `:file{${machine.name}} `,
            mentionKind: null,
            machine: machine.kind,
            isOffline: !machine.connected,
            label: machine.name,
            description:
              machine.environmentId === environmentId
                ? messages(HERE_DESCRIPTION)
                : !machine.connected
                  ? messages(OFFLINE_DESCRIPTION)
                  : machine.cwd === null
                    ? messages(MISSING_DESCRIPTION)
                    : "",
            hint: "",
          }));
      }
      if (mentionFilter.stage === "filters") {
        const typed = mentionFilter.query.toLowerCase();
        const filters: ComposerCommandItem[] = mentionKinds
          .filter((kind) => kind.startsWith(typed))
          .map((kind) => ({
            id: `filter:${kind}`,
            type: "filter",
            query: `:${kind} `,
            mentionKind: kind,
            machine: "server",
            label: messages(MENTION_KIND_LABELS[kind]),
            description: "",
            hint: `@:${kind}`,
          }));
        if (offersMentionMachines && "file".startsWith(typed)) {
          filters.push({
            id: "filter:elsewhere",
            type: "filter",
            query: ":file{",
            mentionKind: null,
            machine: "server",
            label: messages(ELSEWHERE_FILTER_LABEL),
            description: messages(ELSEWHERE_FILTER_DESCRIPTION),
            hint: messages(ELSEWHERE_FILTER_HINT),
          });
        }
        return filters;
      }
      const { searchedTarget } = workspaceEntries;
      const fileMachine =
        isFileSearchElsewhere && mentionMachine && searchedTarget.cwd !== null
          ? {
              environmentId: mentionMachine.environmentId,
              cwd: searchedTarget.cwd,
              label: mentionMachine.name,
            }
          : undefined;
      // Until the debounced search follows, its entries are still those of the machine before.
      const fileEntries =
        searches("file") && searchedTarget.environmentId === fileEnvironmentId
          ? workspaceEntries.entries
          : [];
      return [
        ...(searches("file") && !isFileSearchElsewhere
          ? matchPictures(pictures, pathTriggerQuery)
          : []
        ).map(({ reference, number, fileName, file, previewUrl }) => ({
          id: `picture:${reference.contextId}`,
          type: "picture" as const,
          reference,
          file,
          previewUrl,
          label:
            number === undefined ? messages(msg("Picture")) : messages(msg`Picture ${{ number }}`),
          description: reference.label || fileName,
        })),
        ...(searches("session")
          ? matchComposerThreadItems(
              {
                shells: mentions.threads,
                environmentId,
                linkedEnvironments,
                excludeThreadId: activeThreadId,
                query: pathTriggerQuery,
                now,
                threadOpens,
                isFiltered,
              },
              messages,
            ).map(mentions.withProject)
          : []),
        // An answer to an agent's question carries thread links, not machines.
        ...(questionAttachmentTarget === null && offersMachines && !isFiltered
          ? matchComposerEnvironmentItems(
              {
                environments: mentionableEnvironments,
                linkedEnvironments,
                environmentId,
                query: pathTriggerQuery,
              },
              messages,
            )
          : []),
        ...(searches("model")
          ? matchComposerModelItems({ ...modelMentions, query: pathTriggerQuery, isFiltered })
          : []),
        ...(searches("project")
          ? matchComposerProjectItems({
              projects: mentions.projects,
              environmentId,
              query: pathTriggerQuery,
              isFiltered,
              machines: new Map(
                knownMachines.flatMap((machine) =>
                  machine.connected ? [[machine.environmentId, machine.name] as const] : [],
                ),
              ),
            })
          : []
        ).map((item) => ({
          ...item,
          path: item.onMachine?.name ?? item.path,
          pathKind: "directory" as const,
          searchTarget: {
            environmentId: item.onMachine?.environmentId ?? environmentId,
            cwd: item.onMachine?.cwd ?? gitCwd,
            query: pathTriggerQuery.trim(),
          },
        })),
        ...fileEntries.map((entry) => ({
          id: `path:${entry.kind}:${entry.path}`,
          type: "path" as const,
          path: fileMachine ? entry.path : projectPanelPath(entry.path),
          ...(fileMachine ? { onMachine: fileMachine } : {}),
          pathKind: entry.kind,
          searchTarget: searchedTarget,
          label: basenameOfPath(entry.path).normalize("NFC"),
          description: entry.path
            .slice(0, Math.max(0, entry.path.lastIndexOf("/")))
            .normalize("NFC"),
        })),
        ...mentions.items.filter((item) =>
          item.type === "search-all"
            ? mentionFilter.kind !== "model" && !isFileSearchElsewhere
            : searches("file"),
        ),
      ];
    }
    if (composerTrigger.kind === "slash-command") {
      const builtInSlashCommandItems = [
        {
          id: "slash:model",
          type: "slash-command",
          command: "model",
          label: "/model",
          description: messages(MODEL_COMMAND_DESCRIPTION),
        },
        {
          id: "slash:wrapped",
          type: "slash-command",
          command: "wrapped",
          label: "/wrapped",
          description: messages(WRAPPED_COMMAND_DESCRIPTION),
        },
        ...(secretAvailable
          ? ([
              {
                id: "slash:secret",
                type: "slash-command",
                command: "secret",
                label: "/secret",
                description: messages(SECRET_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(sideChatAvailable
          ? ([
              {
                id: "slash:side",
                type: "slash-command",
                command: "side",
                label: "/side",
                description: sideChatDisabledReason ?? messages(SIDE_COMMAND_DESCRIPTION),
              },
              {
                id: "slash:btw",
                type: "slash-command",
                command: "btw",
                label: "/btw",
                description: sideChatDisabledReason ?? messages(BTW_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(forkAvailable
          ? ([
              {
                id: "slash:fork",
                type: "slash-command",
                command: "fork",
                label: "/fork",
                description: messages(FORK_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
        ...(freshSessionAvailable
          ? ([
              {
                id: "slash:clear",
                type: "slash-command",
                command: "clear",
                label: "/clear",
                description: messages(CLEAR_COMMAND_DESCRIPTION),
              },
            ] as const)
          : []),
      ] satisfies ReadonlyArray<Extract<ComposerCommandItem, { type: "slash-command" }>>;
      const slashMenuSkills = getProviderSkillsForSlashMenu(
        selectedProviderSkills,
        showSkillsInSlashMenu,
      );
      const providerSlashCommandItems = getProviderSlashCommandsForSlashMenu(
        selectedProviderSlashCommands,
        selectedProviderSkills,
        selectedProvider,
        showSkillsInSlashMenu,
      ).map((command) => ({
        id: `provider-slash-command:${selectedProvider}:${command.name}`,
        type: "provider-slash-command" as const,
        provider: selectedProvider,
        command,
        label: `/${command.name}`,
        description: command.description ?? command.input?.hint ?? gt`Run provider command`,
      }));
      const query = composerTrigger.query.trim().toLowerCase();
      const skillItems = slashMenuSkills.map((skill) => ({
        id: `skill:${selectedProvider}:${skill.name}`,
        type: "skill" as const,
        provider: selectedProvider,
        skill,
        label: `/skill:${skill.name}`,
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? gt`${{ scope: skill.scope }} skill` : ""),
      }));
      // T3's `/clear` replaces the provider's, which would clear a session T3 still treats as live.
      const visibleProviderSlashCommandItems = providerSlashCommandItems.filter(
        (item) =>
          (item.command.name !== "compact" || compactSlashCommandAvailable) &&
          item.command.name !== "fork" &&
          (item.command.name !== "clear" || !freshSessionAvailable),
      );
      const slashCommandItems = slashCommandItemsForPromptPosition(
        [...builtInSlashCommandItems, ...visibleProviderSlashCommandItems, ...skillItems],
        slashCommandAtPromptStart,
      );
      return dedupeSlashMenuItems(searchSlashCommandItems(slashCommandItems, query));
    }
    if (composerTrigger.kind === "skill") {
      return searchProviderSkills(selectedProviderSkills, composerTrigger.query).map((skill) => ({
        id: `skill:${selectedProvider}:${skill.name}`,
        type: "skill" as const,
        provider: selectedProvider,
        skill,
        label: formatProviderSkillDisplayName(skill),
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? gt`${{ scope: skill.scope }} skill` : gt`Run provider skill`),
      }));
    }
    if (
      composerTrigger.kind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null
    ) {
      const exactPullRequest =
        exactPullRequestLookup.data?.number === pullRequestTriggerNumber
          ? [
              {
                ...exactPullRequestLookup.data,
                // Only the host: the URL's full repository path would not match the project's selector.
                host: legacyThreadPullRequestKey(exactPullRequestLookup.data).host,
              },
            ]
          : [];
      const matches = /^\d*$/u.test(composerTrigger.query)
        ? filterComposerPullRequestMatches({
            keyOf: threadPullRequestKeyOf,
            entries: [...exactPullRequest, ...(pullRequestLookup.data?.entries ?? [])],
            linked: linkedPullRequests,
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            query: composerTrigger.query,
            limit: COMPOSER_PULL_REQUEST_RESULT_LIMIT,
          })
        : withLinkedComposerPullRequestsFirst({
            keyOf: threadPullRequestKeyOf,
            matches: rankPullRequestMatches(
              (pullRequestLookup.data?.entries ?? []).filter((entry) => {
                if (
                  entry.projectId !== pullRequestProjectId ||
                  entry.repository.trim().toLowerCase() !==
                    pullRequestRepository.trim().toLowerCase()
                ) {
                  return false;
                }
                const provider = pullRequestLookup.data?.providers.find(
                  (candidate) => candidate.host === entry.host,
                );
                return (
                  provider?.searchesOnHost === true ||
                  matchesPullRequestQuery(entry, composerTrigger.query)
                );
              }),
              composerTrigger.query,
            ),
            linked: linkedPullRequests,
            query: composerTrigger.query,
            limit: COMPOSER_PULL_REQUEST_RESULT_LIMIT,
          });
      return matches.map((pullRequest) => ({
        id: `pull-request:${pullRequest.projectId}:${threadPullRequestKeyOf(pullRequest)}`,
        type: "pull-request",
        pullRequest: {
          number: pullRequest.number,
          title: pullRequest.title,
          url: pullRequest.url,
          headBranch: pullRequest.headBranch,
          baseBranch: pullRequest.baseBranch,
          state: pullRequest.state,
          isDraft: pullRequest.isDraft,
        },
        label: `#${pullRequest.number}`,
        description:
          pullRequest.repository.trim().toLowerCase() === pullRequestRepository.trim().toLowerCase()
            ? pullRequest.title
            : `${pullRequest.repository} · ${pullRequest.title}`,
      }));
    }
    return [];
  })();
  // The filter is not part of the name that is looked for.
  const searchTrigger =
    composerTrigger?.kind === "path" && mentionFilter.stage === "search"
      ? {
          ...composerTrigger,
          query: mentionFilter.query,
          ...(composerTrigger.searchQuery === undefined ? {} : { searchQuery: pathTriggerQuery }),
        }
      : null;
  const { items, trigger: settledSearch } = settleComposerSearch({
    trigger: searchTrigger,
    results,
    isPending: workspaceEntries.isPending || isThreadSearchPending,
  });
  const withFilter = (trigger: ComposerTrigger): ComposerTrigger => ({
    ...trigger,
    query: mentionFilter.prefix + trigger.query,
    ...(trigger.searchQuery === undefined
      ? {}
      : { searchQuery: mentionFilter.prefix + trigger.searchQuery }),
  });
  const settledTrigger =
    settledSearch === searchTrigger
      ? composerTrigger
      : settledSearch === null
        ? null
        : withFilter(settledSearch);
  const isLoading =
    (searches("file") && (workspaceEntries.isPending || mentions.isPending)) ||
    ((composerTriggerKind === "skill" || composerTriggerKind === "slash-command") &&
      workspaceSkillsScanning) ||
    (composerTriggerKind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null &&
      (pullRequestLookup.isPending ||
        pullRequestTextQuery !== debouncedPullRequestTextQuery ||
        pullRequestTriggerNumber !== debouncedPullRequestNumber ||
        exactPullRequestLookup.isPending));
  const emptyState = (() => {
    if (composerTriggerKind === "skill") {
      return gt`No skills found. Try / to browse provider commands.`;
    }
    if (composerTriggerKind === "pull-request") {
      if (pullRequestProjectId === null || pullRequestRepository === null) {
        return gt`Pull requests are not available for this project.`;
      }
      if (
        pullRequestLookup.error !== null ||
        pullRequestLookup.data?.errors.some((error) => error.projectId === pullRequestProjectId)
      ) {
        return gt`Pull requests could not be read for this project.`;
      }
      return composerTrigger?.query
        ? gt`No pull request matches ${{ query: composerTrigger.query }}.`
        : gt`No pull requests found in this repository.`;
    }
    if (composerTriggerKind !== "path") return gt`No matching command.`;
    if (mentionFilter.stage === "machines") {
      return gt`No machine matches ${{ query: mentionFilter.query }}.`;
    }
    if (namedMachine !== null && isFileSearchElsewhere) {
      const machine = mentionMachine?.name ?? namedMachine;
      if (!mentionMachine) return gt`No machine is called ${{ machine }}.`;
      if (!mentionMachine.connected) return gt`${{ machine }} is not connected.`;
      if (mentionMachine.cwd === null) return gt`This project is not on ${{ machine }}.`;
    }
    switch (mentionFilter.kind) {
      case "session":
        return isThreadSearchPending ? gt`Searching sessions...` : gt`No matching sessions.`;
      case "project":
        return gt`No matching projects.`;
      case "model":
        return gt`No matching models.`;
      default:
        return (
          (isFileSearchElsewhere ? workspaceEntries.error : null) ??
          gt`No matching files or folders.`
        );
    }
  })();

  return { items, settledTrigger, isLoading, emptyState, mentionFilterRow };
}
