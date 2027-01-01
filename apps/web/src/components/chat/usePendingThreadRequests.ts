import { useClientSettings } from "~/hooks/useSettings";
import { useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  type EnvironmentId,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type AnsweredCard, answeredCard } from "@t3tools/shared/agentText";
import { requestConfirmDialog } from "../../confirmDialog";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { assetEnvironment } from "../../state/assets";
import { orchestrationEnvironment } from "../../state/orchestration";
import { readPreparedConnection } from "../../state/session";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { loadAttachmentFile } from "../ChatView.logic";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  ProviderApprovalDecision,
  UserInputAttachments,
} from "@t3tools/contracts/providerPolicy";
import {
  type PendingThreadRequests,
  questionAnswerModel,
  seedUserInputDraftAnswers,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import { useShallow } from "zustand/react/shallow";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  composerDraftHasUserContent,
  composerFileNeedsReattach,
  type ComposerThreadDraftState,
  composerTargetKey,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { composerDraftContentChanged } from "./composerSend.logic";
import {
  answerContextRecords,
  buildQuestionAnswers,
  derivePendingUserInputProgress,
  namePicturesInAnswer,
  noteQuestionOption,
  pickQuestionOption,
  projectPendingUserInputAnswer,
  typeQuestionAnswer,
} from "../../pendingUserInput";
import {
  hasActiveVoiceInputForQuestionRequest,
  questionAttachmentDraftId,
  useQuestionAttachmentPreparation,
  useQuestionPlaces,
  filesOfWaitingAnswer,
  rememberWaitingAnswer,
  restoreWaitingAnswer,
  trackSentAnswer,
} from "../../questionAttachments";
import {
  questionDraftKey,
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "../../questionAnswers";
import {
  derivePendingApprovals,
  derivePendingUserInputs,
  type PendingUserInput,
} from "../../session-logic";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { useRecentTyping } from "./composerTypingGuard";
import { notifyIfDraftWorkPending } from "./pendingDraftWork";
import { usePreparingComposerImages } from "./preparingComposerImages";

const EMPTY_PENDING_USER_INPUT_ANSWERS: Record<string, PendingUserInputDraftAnswer> = {};
const NO_PENDING_REQUESTS = { approvals: [], userInputs: [] } as const;
const NO_PENDING_APPROVALS: ReturnType<typeof derivePendingApprovals> = [];
const NO_PENDING_USER_INPUTS: ReturnType<typeof derivePendingUserInputs> = [];

interface PendingUserInputDraftScope {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly supportsQuestionAttachments: boolean;
}

function pendingUserInputDraftKeys(scope: PendingUserInputDraftScope) {
  const { environmentId, activeThreadId, activePendingUserInput } = scope;
  return {
    requestKey: questionDraftKey(environmentId, activeThreadId, activePendingUserInput?.requestId),
    questionKeys:
      activeThreadId && activePendingUserInput
        ? activePendingUserInput.questions.map((question) =>
            questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            ),
          )
        : [],
  };
}

const selectQuestionComposerDrafts =
  (keys: ReadonlyArray<string>) =>
  (state: { readonly draftsByThreadKey: Record<string, ComposerThreadDraftState> }) =>
    Object.fromEntries(keys.map((key) => [key, state.draftsByThreadKey[key]]));

const selectQuestionUploadsBlocked =
  (
    keys: ReadonlyArray<string>,
    questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
    environmentId: EnvironmentId,
  ) =>
  (state: ReturnType<typeof useAttachmentUploadStore.getState>) =>
    Object.fromEntries(
      keys.map((key) => {
        const draft = questionComposerDrafts[key];
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        return [
          key,
          attachments.some((attachment) => {
            const upload = state.uploadsByImageId[attachment.id];
            return upload?.status !== "ready" || upload.environmentId !== environmentId;
          }),
        ];
      }),
    );

const selectQuestionPreparations =
  (keys: ReadonlyArray<string>) => (state: { readonly counts: Record<string, number> }) =>
    Object.fromEntries(keys.map((key) => [key, state.counts[key] ?? 0]));

function deriveActivePendingDraft(
  scope: PendingUserInputDraftScope,
  storedPendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer>,
  activePendingQuestionIndex: number,
  questionComposerDrafts: Record<string, ComposerThreadDraftState | undefined>,
  questionUploadsBlocked: Record<string, boolean>,
  questionPreparations: Record<string, number>,
) {
  const { environmentId, activeThreadId, activePendingUserInput, supportsQuestionAttachments } =
    scope;
  // Suggested answers are shown until the user edits them; only edits are stored.
  const activePendingAnswerDrafts: Record<string, PendingUserInputDraftAnswer> =
    activePendingUserInput
      ? seedUserInputDraftAnswers(activePendingUserInput.questions, storedPendingAnswerDrafts)
      : storedPendingAnswerDrafts;
  const activePendingDraftAnswers =
    !activePendingUserInput || !activeThreadId
      ? EMPTY_PENDING_USER_INPUT_ANSWERS
      : Object.fromEntries(
          activePendingUserInput.questions.map((question) => {
            const key = questionAttachmentDraftId(
              environmentId,
              activeThreadId,
              activePendingUserInput.requestId,
              question.id,
            );
            const draft = questionComposerDrafts[key];
            const attachments = draft ? [...draft.images, ...draft.files] : [];
            return [
              question.id,
              {
                ...activePendingAnswerDrafts[question.id],
                attachmentCount: attachments.length,
                attachmentsBlocked:
                  (attachments.length > 0 && !supportsQuestionAttachments) ||
                  (questionPreparations[key] ?? 0) > 0 ||
                  questionUploadsBlocked[key] === true,
              },
            ];
          }),
        );
  const activePendingProgress = activePendingUserInput
    ? derivePendingUserInputProgress(
        activePendingUserInput.questions,
        activePendingDraftAnswers,
        activePendingQuestionIndex,
      )
    : null;
  const activePendingResolvedAnswers = activePendingUserInput
    ? buildQuestionAnswers(activePendingUserInput.questions, activePendingDraftAnswers)
    : null;
  return {
    activePendingDraftAnswers,
    activePendingQuestionIndex,
    activePendingProgress,
    activePendingResolvedAnswers,
  };
}

/**
 * The open question's answers, position and progress. These change on every keystroke, so
 * the composer subscribes to them rather than the chat view.
 */
export function usePendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const storedPendingAnswerDrafts = usePendingUserInputAnswers(
    (state) => state[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
  );
  const activePendingQuestionIndex = usePendingUserInputQuestionIndex(
    (state) => state[requestKey] ?? 0,
  );
  const questionComposerDrafts = useComposerDraftStore(
    useShallow(selectQuestionComposerDrafts(keys)),
  );
  const questionUploadsBlocked = useAttachmentUploadStore(
    useShallow(selectQuestionUploadsBlocked(keys, questionComposerDrafts, scope.environmentId)),
  );
  const questionPreparations = useQuestionAttachmentPreparation(
    useShallow(selectQuestionPreparations(keys)),
  );
  const { environmentId, supportsQuestionAttachments } = scope;
  const canUpload =
    useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
    supportsQuestionAttachments;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a restart ends uploads, and the message box resumes only those of the question it shows
  useEffect(() => {
    if (!canUpload) return;
    for (const [key, draft] of Object.entries(questionComposerDrafts)) {
      for (const image of draft ? [...draft.images, ...draft.files] : []) {
        if (image.type === "file" && composerFileNeedsReattach(image)) continue;
        startAttachmentUpload({ environmentId, image, draftTarget: DraftId.make(key) });
      }
    }
  }, [canUpload, environmentId, questionComposerDrafts]);
  return deriveActivePendingDraft(
    scope,
    storedPendingAnswerDrafts,
    activePendingQuestionIndex,
    questionComposerDrafts,
    questionUploadsBlocked,
    questionPreparations,
  );
}

// Request callbacks read drafts when called, so the chat view never subscribes to them.
function readPendingUserInputDraft(scope: PendingUserInputDraftScope) {
  const { requestKey, questionKeys: keys } = pendingUserInputDraftKeys(scope);
  const questionComposerDrafts = selectQuestionComposerDrafts(keys)(
    useComposerDraftStore.getState(),
  );
  return deriveActivePendingDraft(
    scope,
    usePendingUserInputAnswers.getState()[requestKey] ?? EMPTY_PENDING_USER_INPUT_ANSWERS,
    usePendingUserInputQuestionIndex.getState()[requestKey] ?? 0,
    questionComposerDrafts,
    selectQuestionUploadsBlocked(
      keys,
      questionComposerDrafts,
      scope.environmentId,
    )(useAttachmentUploadStore.getState()),
    selectQuestionPreparations(keys)(useQuestionAttachmentPreparation.getState()),
  );
}

function makePendingCustomAnswerSetter(input: {
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingRequestKey: string;
  readonly writePrompt: (prompt: string) => void;
  readonly setPendingUserInputAnswersByRequestId: (
    update: SetStateAction<Record<string, Record<string, PendingUserInputDraftAnswer>>>,
  ) => void;
}) {
  return (questionId: string, value: string) => {
    const { activePendingUserInput, activePendingRequestKey } = input;
    if (!activePendingUserInput) {
      return;
    }
    const question = activePendingUserInput.questions.find((entry) => entry.id === questionId);
    if (!question || question.allowCustomAnswer === false) {
      return;
    }
    input.writePrompt(value);
    input.setPendingUserInputAnswersByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: {
        ...existing[activePendingRequestKey],
        [questionId]: typeQuestionAnswer(
          question,
          existing[activePendingRequestKey]?.[questionId],
          value,
        ),
      },
    }));
    // Resetting selection before rendering can re-enter Lexical with stale skill-token offsets.
  };
}

export function usePendingThreadRequests(input: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly serverProjection: Pick<ThreadStructure, "thread"> | null;
  /** The thread's pending requests, read apart from `serverProjection` so tool calls leave it be. */
  readonly pendingRequests: PendingThreadRequests | null;
  readonly supportsQuestionAttachments: boolean;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly promptRef: { current: string };
  readonly setThreadError: (threadId: ThreadId, error: string | null) => void;
}) {
  const m = useMessages();
  const {
    environmentId,
    activeThreadId,
    serverProjection,
    pendingRequests: threadPendingRequests,
    supportsQuestionAttachments,
    composerDraftTarget,
    promptRef,
    setThreadError,
  } = input;
  const respondToThreadApproval = useOrchestrationCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToThreadUserInput = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissThreadUserInput = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const reopenThreadUserInput = useAtomCommand(threadEnvironment.reopenUserInput, {
    reportFailure: false,
  });
  const loadTurnItem = useAtomQueryRunner(orchestrationEnvironment.turnItem, {
    reportFailure: false,
  });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  const userInputResponsesInFlight = useRef(new Set<string>());
  const [respondingRequestIds, setRespondingRequestIds] = useState<RuntimeRequestId[]>([]);
  const [respondingUserInputRequestIds, setRespondingUserInputRequestIds] = useState<
    RuntimeRequestId[]
  >([]);
  const setPendingUserInputAnswersByRequestId = usePendingUserInputAnswers.setState;
  const setPendingUserInputQuestionIndexByRequestId = usePendingUserInputQuestionIndex.setState;
  const pendingRequests =
    serverProjection !== null &&
    serverProjection.thread.id === activeThreadId &&
    threadPendingRequests !== null
      ? threadPendingRequests
      : NO_PENDING_REQUESTS;
  // The projection changes on every streamed event, so shared empties keep the
  // composer and approval panel from re-rendering while nothing is pending.
  const pendingApprovals =
    pendingRequests.approvals.length === 0
      ? NO_PENDING_APPROVALS
      : derivePendingApprovals(pendingRequests.approvals);
  const pendingUserInputs =
    pendingRequests.userInputs.length === 0
      ? NO_PENDING_USER_INPUTS
      : derivePendingUserInputs(pendingRequests.userInputs);
  const placeKey = (requestId: RuntimeRequestId) =>
    questionDraftKey(environmentId, activeThreadId, requestId);
  const places = useQuestionPlaces(
    useShallow((state) => pendingUserInputs.map(({ requestId }) => state[placeKey(requestId)])),
  );
  const composerDraftKey = composerTargetKey(composerDraftTarget);
  const holdsDraft = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(composerDraftTarget)),
  );
  const preparesImages = usePreparingComposerImages(composerDraftKey).length > 0;
  const typedJustNow = useRecentTyping((state) => state[composerDraftKey] === true);
  const isWriting = holdsDraft || preparesImages || typedJustNow;
  const opensAsRow = useClientSettings((settings) => settings.questionOpensAs) === "row";
  const staysClosed = isWriting || opensAsRow;
  // Only the user takes the box from an open question or gives it to a closed one. A question
  // without a place gets one once no other is open.
  const openIndex = places.indexOf("open");
  const newIndex = openIndex === -1 ? places.indexOf(undefined) : -1;
  const activePendingUserInput =
    pendingUserInputs[openIndex] ?? (staysClosed ? undefined : pendingUserInputs[newIndex]) ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the place a new question was first shown in, whatever is typed or sent later
  useLayoutEffect(() => {
    if (newIndex === -1) return;
    useQuestionPlaces.setState((state) => {
      const next = { ...state };
      for (const input of pendingUserInputs) {
        const { requestId } = input;
        if (!staysClosed && input === pendingUserInputs[newIndex]) {
          next[placeKey(requestId)] = "open";
        } else if (staysClosed) next[placeKey(requestId)] ??= opensAsRow ? "folded" : "closed";
      }
      return next;
    });
  });
  const openUserInput = (requestId: RuntimeRequestId | null) =>
    useQuestionPlaces.setState((state) => {
      const next = { ...state };
      for (const input of pendingUserInputs) {
        const key = placeKey(input.requestId);
        next[key] = next[key] === "open" || next[key] === "folded" ? "folded" : "closed";
      }
      if (requestId !== null) next[placeKey(requestId)] = "open";
      return next;
    });
  /** Gives the message box to a question, or back to the message when that question has it. */
  const onToggleUserInputStable = useStableCallback((requestId: RuntimeRequestId) =>
    openUserInput(activePendingUserInput?.requestId === requestId ? null : requestId),
  );
  const activePendingRequestKey = questionDraftKey(
    environmentId,
    activeThreadId,
    activePendingUserInput?.requestId,
  );
  const draftScope = {
    environmentId,
    activeThreadId,
    activePendingUserInput,
    supportsQuestionAttachments,
  };
  const activePendingIsResponding = activePendingUserInput
    ? activePendingUserInput.responseCapability === "not_resumable" ||
      respondingUserInputRequestIds.includes(activePendingUserInput.requestId)
    : false;
  const activePendingApproval = pendingApprovals[0] ?? null;

  const onRespondToApproval = async (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    feedback?: string,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    if (
      pendingApprovals.find((approval) => approval.requestId === requestId)?.responseCapability !==
      "live"
    )
      return;

    setRespondingRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await respondToThreadApproval({
      environmentId,
      input: {
        threadId: activeThreadId,
        requestId,
        decision,
        ...(feedback === undefined ? {} : { feedback }),
      },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to submit approval decision.")),
      );
    }
    setRespondingRequestIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };
  const onRespondToApprovalStable = useStableCallback(onRespondToApproval);

  const onRespondToUserInput = async (
    requestId: RuntimeRequestId,
    answers: Record<string, unknown>,
    afterTurn: boolean,
  ) => {
    if (!activeThreadId || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return;
    const pendingInput = pendingUserInputs.find((input) => input.requestId === requestId);
    if (!pendingInput || pendingInput.responseCapability === "not_resumable") return;
    const responseKey = JSON.stringify([environmentId, activeThreadId, requestId]);
    if (userInputResponsesInFlight.current.has(responseKey)) return;
    userInputResponsesInFlight.current.add(responseKey);
    const answerDraftKey = questionDraftKey(environmentId, activeThreadId, requestId);
    const answerDraftBeforePreparation = usePendingUserInputAnswers.getState()[answerDraftKey];
    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const prepareAndRespond = async () => {
      const attachmentsByQuestionId = new Map<string, UserInputAttachments[string]>();
      const providerAnswers = { ...answers };
      const threadDraft = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
      const pick =
        typeof composerDraftTarget !== "string" &&
        threadDraft?.modelSelectionExplicit &&
        threadDraft.activeProvider
          ? threadDraft.modelSelectionByProvider[threadDraft.activeProvider]
          : undefined;
      const questionDrafts = pendingInput.questions.map((question) => {
        const target = questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          requestId,
          question.id,
        );
        const draft = useComposerDraftStore.getState().getComposerDraft(target);
        return { question, target, draft };
      });
      for (const { question, target, draft } of questionDrafts) {
        if ((useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0) return;
        // A skipped optional question has no entry and must not gain an undefined one.
        if (Object.hasOwn(answers, question.id)) {
          providerAnswers[question.id] = projectPendingUserInputAnswer(
            namePicturesInAnswer(answers[question.id], draft?.images ?? []),
            answerContextRecords(draft, threadDraft),
            environmentId,
          );
        }
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        if (attachments.length === 0) continue;
        await refreshExpiredAttachmentUploads({
          environmentId,
          images: attachments,
          draftTarget: target,
        });
        if (
          composerDraftContentChanged(
            draft,
            useComposerDraftStore.getState().getComposerDraft(target),
          )
        ) {
          setThreadError(
            activeThreadId,
            m(msg("Answer changed while preparing attachments. Review it and send again.")),
          );
          return;
        }
        const uploaded = getUploadedAttachments({ environmentId, images: attachments });
        if (!uploaded) {
          setThreadError(
            activeThreadId,
            m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
          );
          return;
        }
        attachmentsByQuestionId.set(question.id, uploaded as UserInputAttachments[string]);
      }
      if (
        usePendingUserInputAnswers.getState()[answerDraftKey] !== answerDraftBeforePreparation ||
        questionDrafts.some(
          ({ target, draft }) =>
            (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0 ||
            composerDraftContentChanged(
              draft,
              useComposerDraftStore.getState().getComposerDraft(target),
            ),
        )
      ) {
        setThreadError(
          activeThreadId,
          m(msg("Answer changed while preparing attachments. Review it and send again.")),
        );
        return;
      }
      if (questionDrafts.some(({ target }) => notifyIfDraftWorkPending(target, m))) return;
      const uploads: Record<string, string> = {};
      for (const { question, draft } of questionDrafts) {
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        attachmentsByQuestionId.get(question.id)?.forEach(({ id }, index) => {
          uploads[attachments[index]!.id] = id;
        });
      }
      const settled = trackSentAnswer(answerDraftKey, providerAnswers, uploads);
      const result = await respondToThreadUserInput({
        environmentId,
        input: {
          threadId: activeThreadId,
          requestId,
          answers: providerAnswers,
          ...questionAnswerModel(pendingInput, serverProjection?.thread.modelSelection, pick),
          ...(attachmentsByQuestionId.size > 0
            ? { attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId) }
            : {}),
          ...(afterTurn && pendingInput.responseMode === "message" ? { afterTurn } : {}),
        },
      });
      settled(result._tag === "Success");
      if (result._tag === "Success" && pendingInput.responseMode === "message") {
        rememberWaitingAnswer(answerDraftKey, {
          answers: answerDraftBeforePreparation ?? {},
          drafts: new Map(
            questionDrafts.map(({ question, draft }) => [
              question.id,
              {
                attachments: draft ? [...draft.images, ...draft.files] : [],
                threadContexts: draft?.threadContexts ?? [],
              },
            ]),
          ),
        });
      }
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          activeThreadId,
          thrownErrorMessage(error, m) ?? m(msg("Failed to submit user input.")),
        );
      }
      return result;
    };
    return prepareAndRespond().finally(() => {
      userInputResponsesInFlight.current.delete(responseKey);
      setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    });
  };

  const onDismissUserInput = async (requestId: RuntimeRequestId) => {
    if (!activeThreadId) return;

    setRespondingUserInputRequestIds((existing) =>
      existing.includes(requestId) ? existing : [...existing, requestId],
    );
    const result = await dismissThreadUserInput({
      environmentId,
      input: { threadId: activeThreadId, requestId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to dismiss the question.")),
      );
    }
    setRespondingUserInputRequestIds((existing) => existing.filter((id) => id !== requestId));
    return result;
  };
  const onDismissUserInputStable = useStableCallback(onDismissUserInput);

  const onReopenUserInput = async (requestId: RuntimeRequestId) => {
    if (!activeThreadId) return;
    const result = await reopenThreadUserInput({
      environmentId,
      input: { threadId: activeThreadId, requestId },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      setThreadError(
        activeThreadId,
        thrownErrorMessage(error, m) ?? m(msg("Failed to open the question again.")),
      );
      return;
    }
    openUserInput(requestId);
  };
  const onReopenUserInputStable = useStableCallback(onReopenUserInput);
  /** Takes an answer out of the queue. The card opens with it, its pictures and files. */
  const onTakeAnswerBackStable = useStableCallback(
    async (waiting: AnsweredCard, cancel: () => Promise<{ readonly _tag: string }>) => {
      if (!activeThreadId) return;
      const threadRef = scopeThreadRef(environmentId, activeThreadId);
      const requestId = RuntimeRequestId.make(waiting.requestId);
      // The queue has only the message; which file belongs to which question is on the card.
      const loaded = await loadTurnItem({
        environmentId,
        input: {
          threadId: activeThreadId,
          itemId: TurnItemId.make(waiting.itemId),
          revision: `answered:${waiting.requestId}`,
        },
      });
      const item = loaded._tag === "Success" ? loaded.value.item : undefined;
      const card = (item?.type === "user_input_request" ? answeredCard(item) : null) ?? waiting;
      const { files, lost } = await filesOfWaitingAnswer(
        placeKey(requestId),
        card,
        async (attachment) => {
          const connection = readPreparedConnection(environmentId);
          if (!connection) throw new Error(m(msg("The environment is not connected.")));
          return loadAttachmentFile({
            attachment,
            environmentId,
            httpBaseUrl: connection.httpBaseUrl,
            createAssetUrl,
          });
        },
      );
      if (
        lost.length > 0 &&
        !(await requestConfirmDialog(
          m(
            msg`These files cannot be loaded and will not come back with the answer: ${{ names: lost.join(", ") }}. Take the answer back anyway?`,
          ),
          { variant: "destructive" },
        ))
      )
        return;
      const result = await cancel();
      if (result._tag !== "Success") return;
      restoreWaitingAnswer(threadRef, { ...card, requestId: waiting.requestId }, files);
      openUserInput(requestId);
    },
  );

  const setActivePendingUserInputQuestionIndex = (nextQuestionIndex: number) => {
    if (!activePendingUserInput) {
      return;
    }
    setPendingUserInputQuestionIndexByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: nextQuestionIndex,
    }));
  };

  const onShowActivePendingUserInputQuestionStable = useStableCallback(
    setActivePendingUserInputQuestionIndex,
  );

  const changeActiveAnswer = (
    questionId: string,
    change: (
      question: PendingUserInput["questions"][number],
      draft: PendingUserInputDraftAnswer | undefined,
    ) => PendingUserInputDraftAnswer,
  ) => {
    const question = activePendingUserInput?.questions.find((entry) => entry.id === questionId);
    if (!question) return;
    setPendingUserInputAnswersByRequestId((existing) => ({
      ...existing,
      [activePendingRequestKey]: {
        ...existing[activePendingRequestKey],
        [questionId]: change(question, existing[activePendingRequestKey]?.[questionId]),
      },
    }));
  };
  const onSelectActivePendingUserInputOptionStable = useStableCallback(
    (questionId: string, optionValue: string) =>
      changeActiveAnswer(questionId, (question, draft) =>
        pickQuestionOption(question, draft, optionValue),
      ),
  );
  const onNoteActivePendingUserInputOptionStable = useStableCallback(
    (questionId: string, optionValue: string, text: string) =>
      changeActiveAnswer(questionId, (question, draft) =>
        noteQuestionOption(question, draft, optionValue, text),
      ),
  );

  const writePrompt = useStableCallback((prompt: string) => {
    promptRef.current = prompt;
  });
  const onChangeActivePendingUserInputCustomAnswer = makePendingCustomAnswerSetter({
    activePendingUserInput,
    activePendingRequestKey,
    writePrompt,
    setPendingUserInputAnswersByRequestId,
  });

  /** `afterTurn` holds for a question that the agent does not wait for. */
  const onAdvanceActivePendingUserInput = (afterTurn: boolean) => {
    if (!activePendingUserInput || activePendingUserInput.responseCapability === "not_resumable") {
      return;
    }
    const { activePendingProgress, activePendingResolvedAnswers } =
      readPendingUserInputDraft(draftScope);
    if (!activePendingProgress) return;
    if (
      activeThreadId &&
      activePendingProgress.activeQuestion &&
      notifyIfDraftWorkPending(
        questionAttachmentDraftId(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          activePendingProgress.activeQuestion.id,
        ),
        m,
      )
    ) {
      return;
    }
    if (activePendingProgress.isLastQuestion) {
      if (
        activeThreadId &&
        hasActiveVoiceInputForQuestionRequest(
          environmentId,
          activeThreadId,
          activePendingUserInput.requestId,
          activePendingUserInput.questions,
        )
      ) {
        return;
      }
      if (activePendingResolvedAnswers) {
        void onRespondToUserInput(
          activePendingUserInput.requestId,
          activePendingResolvedAnswers,
          afterTurn,
        );
      }
      return;
    }
    if (!activePendingProgress.canAdvance) return;
    setActivePendingUserInputQuestionIndex(activePendingProgress.questionIndex + 1);
  };
  const onAdvanceActivePendingUserInputStable = useStableCallback(onAdvanceActivePendingUserInput);

  const onPreviousActivePendingUserInputQuestion = () => {
    const { activePendingProgress } = readPendingUserInputDraft(draftScope);
    if (!activePendingProgress) {
      return;
    }
    setActivePendingUserInputQuestionIndex(Math.max(activePendingProgress.questionIndex - 1, 0));
  };
  const onPreviousActivePendingUserInputQuestionStable = useStableCallback(
    onPreviousActivePendingUserInputQuestion,
  );

  return {
    pendingApprovals,
    pendingUserInputs,
    activePendingApproval,
    activePendingUserInput,
    activePendingIsResponding,
    respondingRequestIds,
    onRespondToApproval: onRespondToApprovalStable,
    onDismissUserInput: onDismissUserInputStable,
    onReopenUserInput: onReopenUserInputStable,
    onTakeAnswerBack: onTakeAnswerBackStable,
    onToggleUserInput: onToggleUserInputStable,
    onShowActivePendingUserInputQuestion: onShowActivePendingUserInputQuestionStable,
    onSelectActivePendingUserInputOption: onSelectActivePendingUserInputOptionStable,
    onNoteActivePendingUserInputOption: onNoteActivePendingUserInputOptionStable,
    onChangeActivePendingUserInputCustomAnswer,
    onAdvanceActivePendingUserInput,
    onAdvanceActivePendingUserInputStable,
    onPreviousActivePendingUserInputQuestion: onPreviousActivePendingUserInputQuestionStable,
  };
}
