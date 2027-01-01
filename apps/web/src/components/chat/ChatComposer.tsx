import { composerRequiresModifier } from "@t3tools/client-runtime/composer-shortcut-context";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import type { ComposerAttachmentInsertion } from "@t3tools/client-runtime/composer-editor/attachment-insertion";
import { useRightPanelStore } from "~/rightPanelStore";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type ChatAttachment as ContractChatAttachment,
  type ChatFileAttachment,
  type ChatImageAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import type {
  ComposerContextId,
  ResponseContextRecord,
  ThreadContextRecord,
  EnvironmentContextRecord,
  ComposerContextRecord,
} from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { EnvironmentRequestInvalidError } from "@t3tools/contracts/environmentHttp";
import {
  type PreviewAnnotationPayload,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
} from "@t3tools/contracts/ipc";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import type {
  EnvironmentConnectionPresentation,
  IndirectUploadRoute,
} from "@t3tools/client-runtime/connection";
import {
  executeAtomQuery,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatComposerModelMention } from "@t3tools/client-runtime/composer-model-mentions";
import { isPasteAsTextShortcut } from "@t3tools/client-runtime/text-paste";
import {
  detectPastedSecrets,
  pastedSecretReference,
  pastedSecretReferenceFiles,
  secretRequestFailureMessage,
  type PastedSecretSource,
} from "@t3tools/client-runtime/secret-request";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isTriggerAtPromptStart, serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { joinedPath } from "@t3tools/shared/path";
import { createModelSelection, normalizeModelSlug } from "@t3tools/shared/model";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import {
  lazy,
  memo,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { createPortal, flushSync } from "react-dom";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import {
  environmentContextRecord,
  machineFileContextRecord,
  formatComposerContextReference,
  threadContextRecord,
  toKindScopedComposerContextId,
  collectNamedContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useOpenLink } from "~/browser/useOpenLink";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  collectInlineContextIds,
  type ComposerContextReference,
  ensureInlineContextReferences,
  formatInlineContextReference,
  insertInlineContextReference,
  inlineContextReferenceReplacement,
  leadingBoundary,
  removeInlineContextReference,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import {
  attachmentContextRecord,
  copyableAttachmentContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextRecord,
  reviewCommentContextId,
  reviewCommentContextReference,
  reviewCommentContextRecord,
  terminalContextReference,
  terminalContextRecord,
  threadContextReference,
  environmentContextReference,
  imageContextReference,
  draftContextIds,
  isPictureName,
} from "~/lib/composerContextRecords";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import { readThreadShell } from "~/state/entities";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import { threadContextAttachment } from "~/lib/threadContextAttachment";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import { ArrowRightIcon, BuildingIcon, PlayIcon, ReplyIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { assistantCitationLabel } from "@t3tools/shared/assistantCitations";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import {
  composerRunsDraftLocally,
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
  type ForkLatest,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  addedOrderIndex,
  type AttachmentAddition,
} from "@t3tools/client-runtime/state/attachments";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import {
  providerSkillHasFile,
  providerSkillInstructions,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { useAtomValue } from "@effect/atom-react";
import { type MentionEdit, registerMentionComposer } from "~/workspaces/mentionPlace";
import { followCaret } from "~/workspaces/mentionPlace.logic";
import { copySnapshot } from "./copySnapshot";
import { recordingFile } from "../files/voiceWaveform";
import { readVoiceRecording, saveVoiceRecording } from "../../lib/voiceRecordingStore";
import { SendOptions } from "./SendOptions";
import type { ComposerDrafts } from "./useSessionDrafts";
import { VoiceInputSetup } from "./VoiceInputSetup";
import { forgetTyping, noteTyping } from "./composerTypingGuard";
import { useComposerTypingGuard } from "./useComposerTypingGuard";
import { insertAttachmentReferencesForDraft } from "./composerAttachmentReferences";
import { DESKTOP_PASTE_AS_TEXT_EVENT } from "../../lib/desktopPasteAsText";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { isPreviewFocused } from "../../lib/previewFocus";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import {
  draftRuntimeModeLimitsInstance,
  draftSupportedRuntimeModes,
  resolveCompatibleRuntimeMode,
  runtimeModeConfig,
  resolveRuntimeModeOptions,
  runtimeModeDenial,
} from "./runtimeModeConfig";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  importPastedComposerText,
  type PastedComposerClipboard,
  readPastedComposerClipboard,
  readPastedPlainText,
} from "../composerInlineTokenPaste";
import {
  changeQuestionAttachmentPreparation,
  createPendingUserInputVoicePersistentDraft,
  hasActiveVoiceInputForQuestionRequest,
  questionAttachmentDraftId,
  trackOpenQuestionAttachmentDraft,
  trackPendingUserInputRequest,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import { questionDraftKey, usePendingUserInputAnswers } from "../../questionAnswers";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { type PictureMenuPlace, showPictureMenu } from "./pictureMenu";
import { picturesToDescribeAtom, skipPictureToDescribe } from "./picturesToDescribe";
import { projectEnvironment } from "../../state/projects";
import {
  canFallbackLocalFileToPath,
  type FolderDropTarget,
  folderDropTarget,
  resolveLocalFilePath,
} from "./folderDrop";
import { wslImagePasteReader } from "./composerFocusRedirect";
import { splitTransferredFiles } from "./workspaceFileDrop";
import {
  clampCollapsedComposerCursor,
  type ComposerTrigger,
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  sendAndNextChordMeanings,
  composerStateAtPromptEnd,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  formatAssistantCitationForComposer,
  isComposerMenuShown,
  isPathSuggestionCurrent,
  extendReplacementRangeForTrailingSpace,
  replaceTextRange,
} from "../../composer-logic";
import { DEFAULT_COMPOSER_PLACEHOLDER } from "../../composerPlaceholder";
import {
  cloneComposerImageForRetry,
  deriveComposerSendState,
  getAntigravitySendBlockReason,
} from "../ChatView.logic";
import { threadHasStarted } from "../../lib/chatThreadActions";
import {
  dataTransferHasComposerMention,
  makeComposerMentionDragHandlers,
} from "./composerMentionDrag";
import { serializeComposerImages } from "./composerImagePersistence";
import {
  isInsideCollapsedComposerControls,
  isInsideRestingComposerControlScope,
  markOpenToEffort,
  markOpenToPermissions,
} from "./composerEventScope";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerContextInsertionHandler,
  type ComposerThreadTarget,
  type NewCitationComment,
  DraftId,
  composerFileNeedsReattach,
  composerDraftHasNonPromptContent,
  composerDraftHasUserContent,
  composerTargetKey,
  isFollowUpDraft,
  markFollowUpDraft,
  readComposerDraftPrompt,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../composerDraftStore";
import { buildDraftThreadRouteParams, buildThreadRouteParams } from "../../threadRoutes";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { ComposerStashMenu } from "./ComposerStashMenu";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { type MentionablePicture, useComposerMenuItems } from "./useComposerMenuItems";
import type { DraftPictureMove } from "@t3tools/client-runtime/composer-editor/draft-pictures";
import type { ComposerHistoryStep } from "@t3tools/client-runtime/composer-editor/undo-grouping";
import { useComposerMultilinePrompt } from "./useComposerMultilinePrompt";
import {
  type ComposerTextChange,
  type DraftPicture,
  movePictures,
  type QueuedAttachmentContextBinding,
  reconcileAttachmentContextReferences,
  retireReplacedPictures,
  unnamedPictureIds,
  useRetainedContextPayloads,
} from "./composerContextUndo";
import { ComposerBanner } from "./ComposerBanner";
import { ReadAloudBar } from "./ReadAloudBar";
import type { Editor } from "@tiptap/core";
import { composerMainSurfaceClassName } from "./ComposerSurface";
import { PLAIN_SEND_CLASS, usePlainMessageActions } from "./plainMessageActions";
import { ComposerResizeHandle, composerHeightStyle } from "./ComposerResizeHandle";
import {
  composerBoxKey,
  QUESTION_WINDOW_BOX,
  setComposerHeight,
  useComposerHeight,
} from "./composerHeightStore";
import { useFoldedCardRoom } from "./cardRoom";
import { useChatCanvas } from "./ChatCanvasContext";
import { ComposerFormatBar, useShowsComposerFormatBar } from "./ComposerFormatBar";
import {
  type OptionNoteTarget,
  type OptionNoteTools,
  OptionNoteToolsContext,
} from "./OptionNoteBox";
import { CollapsedComposerPromptPreview } from "./CollapsedComposerPromptPreview";
import { ComposerBannerStack, type ComposerBannerStackItem } from "./ComposerBannerStack";
import {
  attachmentsToReleaseOnUploadCapabilityLoss,
  classifyComposerAttachmentFile,
  composerOtherFilesForPresentation,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
  fileFitsUploadLimit,
  isPreviewableComposerVideo,
  clipboardHtmlImageContent,
  imagesToAttachBesidePastedText,
  shouldHandleComposerAttachmentPaste,
  readComposerImageBytes,
  clipboardImageNotReady,
} from "./composerAttachmentFiles";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { prepareImageForAttachment } from "../../lib/imageCompression";
import {
  releaseAttachmentUpload,
  releaseDraftAttachment,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
} from "../../lib/attachmentUploadQueue";
import { attachmentUploadBlockReason } from "../../lib/attachmentUploadState";
import { useDictationShortcut } from "../../speech/useDictationShortcut";
import { useDictationSubmissionShortcut } from "../../speech/useDictationSubmissionShortcut";
import {
  useEnvironmentSpeechInput,
  type VoiceInputPersistentDraft,
} from "../../speech/useEnvironmentSpeechInput";
import {
  ComposerDictationLevelPill,
  ComposerSpeechControls,
  ComposerSpeechNotice,
} from "./ComposerSpeechButton";
import { shortcutLabelForCommand, type ShortcutMatchContext } from "../../keybindings";
import type { TerminalContextDraft, TerminalContextSelection } from "../../lib/terminalContext";
import {
  shouldUseCompactComposerPrimaryActions,
  shouldUseCompactComposerFooter,
} from "../composerFooterLayout";
import {
  type CitationComments,
  type ComposerCitationCommentRequest,
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap as ComposerPromptEditor,
} from "../ComposerPromptEditorTiptap";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import { useThreadContextDrop, threadContextDropTargetProps } from "./threadContextDrag";
import { droppedThreadContextRecord } from "./threadContextDrop.logic";
import {
  type ComposerCommandItem,
  ComposerCommandMenu,
  composerSuggestionOptionId,
} from "./ComposerCommandMenu";
import { mentionTabBeside } from "./MentionFilterRow";
import {
  ComposerAttachButton,
  ComposerAttachInput,
  ComposerAttachmentFileList,
  ComposerAttachmentMediaRow,
  ComposerFilePreviewDialog,
  ComposerQueuedAttachmentRow,
  ComposerThumbnailRows,
  ComposerRestingImagePreviews,
} from "./ComposerAttachmentStrip";
import {
  CollapsedComposerStopAction,
  ComposerPrimaryActions,
  type ComposerStopHandle,
} from "./ComposerPrimaryActions";
import { ComposerFooterPrimaryActions } from "./ComposerFooterControls";
import { FileLinkOpenerContext } from "../files/fileLinkOpener";
import { openFileLinkFromChat } from "../files/FilePreviewDialog";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import { buildPullRequestReferenceContext } from "../pullRequest/pullRequestDetail.logic";
import { getComposerPromptInjectionState, getComposerReasoningStep } from "./composerProviderState";
import { readPromptUltrathink } from "./TraitsPicker";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import {
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import {
  getComposerPromptLengthValidationMessage,
  getComposerSubmissionValidationMessage,
  isComposerSubmissionBlocked,
  submitComposerDraft,
} from "./composerSubmission";
import { ComposerPromptLengthValidation } from "./ComposerPromptLengthValidation";
import { notifyIfDraftWorkPending, pendingDraftWork } from "./pendingDraftWork";
import { importComposerThreadAttachment } from "./composerThreadImport";
import { toastManager } from "../ui/toast";
import { openAssistantCitation, sideChatParentId } from "../../lib/assistantCitationNavigation";
import { Button } from "../ui/button";
import { closeOpenPopups } from "../ui/open-popups";
import { Spinner } from "../ui/spinner";
import { useManagedPolicy } from "../../state/managedPolicy";
import { hasProviderSetup } from "./ProviderStatusBanner";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../modelSelection";
import { isVideoAttachment, type SessionPhase, type Thread } from "../../types";
import type { ComposerPromptHistory, ComposerPromptHistoryPosition } from "./composerPromptHistory";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";
import type { PendingApproval, PendingUserInput } from "../../session-logic";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Kbd } from "../ui/kbd";
import { fillPendingSecretRequest } from "./SecretRequestCard";
import {
  appendPendingKeys,
  getPendingKeys,
  hasPendingKeys,
  isPendingKey,
  usePendingKeys,
} from "./pendingKeys";
import { PastedSecretChips } from "./PastedSecretChips";
import { AddSecretDialog } from "./AddSecretDialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useHasSoftwareKeyboard,
  useSoftwareKeyboardOpen,
} from "../../hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { TimelineScrollKey } from "./pageScrollController";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { readHostEnvironmentId } from "../../state/primaryEnvironment";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import { type ReviewCommentContext, withReviewCommentText } from "../../reviewCommentContext";
import { useComposerRestingTransition } from "./useComposerRestingTransition";
import {
  ComposerCommandMenuLayer,
  DeferredComposerCommandMenuLayer,
} from "./ComposerCommandMenuLayer";
import { useRestingComposerControlsLayout } from "./useRestingComposerControlsLayout";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import {
  RuntimeModeLimitsTargetContext,
  runtimeModeLimitsTarget,
  useProviderRuntimeModeLimits,
} from "../../state/runtimeModeLimits";
import { useComposerProviderModel } from "./useComposerProviderModel";
import { useComposerImageGroups } from "./useComposerImageGroups";
import { useComposerPictureNumbers } from "./useComposerPictureNumbers";
import { type QueuedMessageStashMove, useComposerStash } from "./useComposerStash";
import { registerCommands } from "../../shortcuts/dispatcher";
import { isSideChatShortcutTarget } from "./useChatShortcuts";
import type { NoteMentionTools } from "./useNoteMentions";
import { useComposerContextImport } from "./useComposerContextImport";
import {
  type LocalFilePathFallbackEntry,
  useComposerAttachmentIntake,
} from "./useComposerAttachmentIntake";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./queuedMessageEdit";
import {
  cancelHeldComposerSend,
  composerAttachmentCancelGeneration,
  countPreparingComposerImages,
  getPreparingComposerImages,
  invalidatePendingSubmit,
  isReadyPicture,
  type PreparingComposerImage,
  removePreparingComposerImages,
  useComposerSendHeld,
  usePreparingComposerImages,
  useShownPreparingComposerImages,
  useSubmitAfterPreparingImages,
} from "./preparingComposerImages";
import { HELD_COMPOSER_SEND_BANNER_ID } from "./ComposerHeldSendBanner";
import { useLayoutMode } from "../../hooks/useSettings";
import { ComposerControlsBar } from "./ComposerControlsBar";
import { composerCommandKeyHandler } from "./composerCommandKey";
import { promptSuggestionToAccept, usePromptSuggestion } from "./usePromptSuggestion";
import { useFreshSessionArmed } from "./freshSessionArms";
import { workingWindow } from "../../threadPopoutStore";
import { useShownComposerDraft } from "./useShownComposerDraft";

const COMPOSER_TOOLS_CLASS = cn(
  "flex min-w-40 flex-1 items-center gap-2",
  // Without names every control has its own width, so the footer wraps only when they do not fit.
  "@max-[19rem]/composer-surface:min-w-min group-data-wide-actions/composer-footer:@max-[25rem]/composer-surface:min-w-min",
  "@max-[19rem]/composer-surface:[&_:is([data-chat-provider-model-picker-label],[data-composer-control-label])]:hidden group-data-wide-actions/composer-footer:@max-[25rem]/composer-surface:[&_:is([data-chat-provider-model-picker-label],[data-composer-control-label])]:hidden",
  "@max-[19rem]/composer-surface:[&_[data-chat-provider-model-picker]]:min-w-0 group-data-wide-actions/composer-footer:@max-[25rem]/composer-surface:[&_[data-chat-provider-model-picker]]:min-w-0",
  "@max-[17rem]/composer-surface:[&_[data-context-figure]]:hidden group-data-wide-actions/composer-footer:@max-[22rem]/composer-surface:[&_[data-context-figure]]:hidden",
);

// The editor-like layout goes by the room these tools have, whatever stands beside them: the context
// figure goes first, then the model's name is cut, then name and effort go. Where not even the icons
// fit, the row wraps.
const EDITOR_COMPOSER_TOOLS_CLASS = cn(
  "@container/composer-tools flex min-w-26 flex-1 items-center gap-2",
  "@max-[15rem]/composer-tools:[&_[data-context-figure]]:hidden",
  "[&_[data-chat-provider-model-picker]]:min-w-0",
  "@max-[11rem]/composer-tools:[&_:is([data-chat-provider-model-picker-label],[data-composer-control-label])]:hidden @max-[11rem]/composer-tools:[&_[data-chat-provider-model-picker]]:min-w-min",
);

const isEnvironmentRequestInvalidError = Schema.is(EnvironmentRequestInvalidError);

const NO_OPTION_NOTES: Readonly<Record<string, { readonly text: string }>> = {};

function consumePasteAsTextShortcut(deadline: { current: number }): boolean {
  const armed = Date.now() <= deadline.current;
  deadline.current = 0;
  return armed;
}

export interface ChatComposerHandle {
  focusAtEnd: () => void;
  focusAt: (cursor: number) => void;
  addDroppedFiles: (files: File[]) => void;
  readonly acceptsNewAttachments: boolean;
  /**
   * Stages files only when this composer belongs to `threadRef`: null for another thread, else
   * whether intake staged any of them (it reports its own rejections).
   */
  attachFilesToThread: (
    threadRef: ScopedThreadRef,
    files: File[],
    options?: {
      readonly focus?: boolean;
      readonly reservedDraftKey?: string;
      /** Opens the window for the description of the added picture. */
      readonly describe?: boolean;
    },
  ) => Promise<boolean> | null;
  getAttachmentTargetKey: () => string;
  /** Words in an open window of a picture or quote, which the draft does not hold yet. */
  hasUnsavedWords: () => boolean;
  /** The largest such file `threadRef`'s composer stages, or why it can't; null for another thread. */
  attachmentLimitFor: (
    threadRef: ScopedThreadRef,
    file: Pick<File, "name" | "type">,
  ) =>
    | { readonly maxBytes: number; readonly indirectRoute: IndirectUploadRoute | null }
    | { readonly error: string }
    | null;
  /**
   * Adds a file on this machine by its path, only where the agent may read this machine's files
   * and its backend is known to share this disk. Null for another thread.
   */
  attachLocalFilePathToThread: (
    threadRef: ScopedThreadRef,
    path: string,
  ) => Promise<boolean> | null;
  addDroppedFolders: (folders: File[]) => void;
  hasPendingAttachments: () => boolean;
  insertTextAtEnd: (
    text: string,
    options?: {
      ensureLeadingBoundary?: boolean;
      clipboardPaste?: PastedComposerClipboard;
      focus?: boolean;
    },
  ) => boolean;
  pasteTextAtEnd: (
    clipboardData: DataTransfer,
    options: { bypassAutoAttachment: boolean; trusted: boolean },
  ) => boolean;
  citeAssistantText: (
    citation: AssistantCitation,
    sourceAnchor?: AssistantCitationSourceAnchor,
  ) => boolean;
  replyToResponse: (response: ResponseContextRecord) => boolean;
  openModelPicker: () => void;
  stepReasoningEffort: (direction: 1 | -1) => void;
  toggleModelPicker: () => void;
  openControl: (command: KeybindingCommand) => void;
  isModelPickerOpen: () => boolean;
  isVoiceInputActive: () => boolean;
  /** Stops the running turn through the visible Stop button; false when none is mounted. */
  /** Answers the open question the other way than set: now, or after the turn. False without one. */
  answerOtherWay: () => boolean;
  /** Puts an open question back above the message. False when none is open. */
  closeQuestion: () => boolean;
  /** `confirm` asks for a second press first. False when there is no Stop button. */
  requestStop: (options?: { readonly confirm: boolean }) => boolean;
  isCaretAtStart: () => boolean;
  compactContext: () => void;
  readSnapshot: () => {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  };
  resetCursorState: (options?: {
    cursor?: number;
    prompt?: string;
    detectTrigger?: boolean;
  }) => void;
  addTerminalContext: (selection: TerminalContextSelection) => void;
  getSendContext: () => {
    answeringPendingUserInput: boolean;
    prompt: string;
    images: ComposerImageAttachment[];
    files: ComposerFileAttachment[];
    terminalContexts: TerminalContextDraft[];
    previewAnnotations: PreviewAnnotationPayload[];
    reviewComments: ReviewCommentContext[];
    threadContexts: ThreadContextRecord[];
    environmentContexts: EnvironmentContextRecord[];
    selectedPromptEffort: string | null;
    selectedModelSelection: ModelSelection;
    multipleModelSelections: ReadonlyArray<ModelSelection> | null;
    providerAvailable: boolean;
    selectedProvider: ProviderDriverKind;
    selectedModel: string;
    selectedProviderModels: ReadonlyArray<ServerProvider["models"][number]>;
    shownPendingApprovalIds: ReadonlyArray<RuntimeRequestId>;
  };
  validateProviderInput: (providerInput: string) => boolean;
  /** Null where the message cannot be kept as a draft of the session. */
  getDrafts: () => ComposerDrafts | null;
  sendAndCloseTab: () => boolean;
  setMultipleModelSelections: (selections: ReadonlyArray<ModelSelection>) => void;
}

export interface ChatComposerProps {
  /** Runs on each edit of the message, but not of an answer to a question. */
  onPromptEdit: () => void;
  composerDraftTarget: ScopedThreadRef | DraftId;
  environmentId: EnvironmentId;
  canOperateThread: boolean;
  attachmentUploadsCapabilityKnown: boolean;
  supportsAttachmentUploads: boolean;
  supportsQuestionAttachments: boolean;
  maxFileAttachmentBytes: number | null;
  indirectUploadRoute: IndirectUploadRoute | null;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
  multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  supportsMultipleModels: boolean;
  onMultipleModelSelectionsChange: React.Dispatch<
    React.SetStateAction<ReadonlyArray<ModelSelection> | null>
  >;

  activeThreadId: ThreadId | null;
  activeThread: Thread | undefined;
  activeThreadRuns: ReadonlyArray<OrchestrationV2Run>;
  readPromptHistory: () => ComposerPromptHistory;
  forceExpandedOnMobile: boolean;
  projectSelectionRequired: boolean;

  phase: SessionPhase;
  canInterrupt: boolean;
  isSendBusy: boolean;
  canResume: boolean;
  isRevertingCheckpoint?: boolean;
  sendDisabledReason: string | null;
  isPreparingWorktree: boolean;
  canSteer: boolean;
  turnTakesText: boolean;
  bannerItems: readonly ComposerBannerStackItem[];
  /** The Scroll to end button is showing just above the composer, where the level pill floats. */
  scrollToEndShown?: boolean;
  /** The thread's queued messages, attached above the composer. */
  queuedRuns?: ReactNode;
  drafts?: ComposerDrafts | null;
  contextMeter?: ReactNode;
  resumeCompactionTokens: number | null;
  keepFullHistory: boolean;
  onToggleKeepFullHistory: () => void;
  onUsageLimitsCommand?: (() => void) | undefined;
  sideChatAvailable?: boolean;
  sideChatDisabledReason?: string | null;
  onForkLatest?: ForkLatest | undefined;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  onFreshSession?: (() => void) | undefined;
  environmentUnavailable: {
    readonly label: string;
    readonly connection: EnvironmentConnectionPresentation;
  } | null;

  activePendingApproval: PendingApproval | null;
  pendingApprovals: PendingApproval[];
  onHeldRequestIdsChange: (requestIds: ReadonlySet<string>) => void;
  /** Every open question; the composer answers `activePendingUserInput`, if any. */
  pendingUserInputs: PendingUserInput[];
  activePendingUserInput: PendingUserInput | null;
  activePendingIsResponding: boolean;
  respondingRequestIds: RuntimeRequestId[];

  runtimeMode: RuntimeMode;
  defaultRuntimeMode?: RuntimeMode;

  lockedProvider: ProviderDriverKind | null;
  providerStatuses: ServerProvider[];
  providerCatalogKnown: boolean;
  activeProjectDefaultModelSelection: ModelSelection | null | undefined;
  activeThreadModelSelection: ModelSelection | null | undefined;
  reportedModelSelection?: ModelSelection | null;
  activeProjectId: ProjectId | null;
  projectName?: string | undefined;

  compactThreadUnavailable: boolean;
  compactDisabled: boolean;

  resolvedTheme: "light" | "dark";
  settings: UnifiedSettings;
  keybindings: ResolvedKeybindingsConfig;
  getShortcutContext: (eventTarget: EventTarget | null) => ShortcutMatchContext;
  terminalOpen: boolean;
  gitCwd: string | null;
  pullRequestProjectId: ProjectId | null;
  pullRequestRepository: string | null;
  threadPullRequests: ReadonlyArray<ThreadPullRequestLink> | undefined;
  onComposerOverlayHeightChange: (height: number) => void;
  /** The new-thread strip names the permissions, so the controls row hides its chip. */
  permissionsShownInStrip: boolean;

  promptRef: React.RefObject<string>;
  composerImagesRef: React.RefObject<ComposerImageAttachment[]>;
  composerFilesRef: React.RefObject<ComposerFileAttachment[]>;
  composerTerminalContextsRef: React.RefObject<TerminalContextDraft[]>;
  composerRef: React.RefObject<ChatComposerHandle | null>;
  onPageScrollKeyDown: (key: TimelineScrollKey, repeat: boolean) => boolean;
  onPageScrollKeyUp: (key: string) => void;
  onPageScrollRelease: () => void;

  editingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }> | null;
  removedEditingQueuedAttachments?: ReadonlyArray<QueuedAttachmentContextBinding> | undefined;
  onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  onRestoreEditingQueuedAttachment?: ((attachment: ContractChatAttachment) => void) | undefined;
  canMoveEditingQueuedMessageToStash?: boolean | undefined;
  onMoveEditingQueuedMessageToStash?:
    | ((move: QueuedMessageStashMove) => Promise<boolean>)
    | undefined;

  onCompactContext: () => void;
  onSend: (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
  ) => void;
  onSteerNextQueuedMessage: () => boolean;
  /** Queued messages, or background work the thread waits on. */
  threadOwesWork: () => boolean;
  captureDetachedSend?: () => (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    directAnnotation?: {
      annotation: PreviewAnnotationPayload;
      image: ComposerImageAttachment | null;
    },
    detachedOverride?: {
      readonly prompt: string;
      readonly sendContext: ReturnType<ChatComposerHandle["getSendContext"]>;
    },
  ) => void;
  onResume: () => void;
  onInterrupt: () => void;
  onSelectActivePendingUserInputOption: (questionId: string, optionValue: string) => void;
  onNoteActivePendingUserInputOption: (
    questionId: string,
    optionValue: string,
    text: string,
  ) => void;
  onDismissActivePendingUserInput: (requestId: RuntimeRequestId) => void;
  onTogglePendingUserInput: (requestId: RuntimeRequestId) => void;
  onPreviousActivePendingUserInputQuestion: () => void;
  onShowActivePendingUserInputQuestion: (questionIndex: number) => void;
  onChangeActivePendingUserInputCustomAnswer: (
    questionId: string,
    value: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
  ) => void;

  onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean },
  ) => void;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;

  focusComposer: () => void;
  scheduleComposerFocus: () => void;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  onExpandImage: (preview: ExpandedImagePreview) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
}

const LazyComposerAddProviderDialog = lazy(() =>
  import("./ComposerAddProviderDialog").then((module) => ({
    default: module.ComposerAddProviderDialog,
  })),
);

const NO_PROVIDER_SKILLS: ServerProvider["skills"] = [];
const NO_PROVIDER_SLASH_COMMANDS: ServerProvider["slashCommands"] = [];

// Component-local cursor clamp cache: avoids re-tokenizing unchanged prompts on caret moves
// and reuses already-bounded selections emitted by the Tiptap editor on edits.
function createPromptCursorClamper() {
  let cachedPrompt: string | undefined;
  let cachedCollapsedLength = 0;
  let boundedEditorPrompt: string | undefined;
  let boundedEditorCursor = -1;
  return {
    markEditorCursor(prompt: string, cursor: number) {
      boundedEditorPrompt = prompt;
      boundedEditorCursor = cursor;
    },
    clamp(prompt: string, cursor: number): number {
      if (prompt === boundedEditorPrompt && cursor === boundedEditorCursor) {
        return cursor;
      }
      if (prompt !== cachedPrompt) {
        cachedCollapsedLength = clampCollapsedComposerCursor(prompt, Number.POSITIVE_INFINITY);
        cachedPrompt = prompt;
      }
      if (!Number.isFinite(cursor)) return cachedCollapsedLength;
      return Math.max(0, Math.min(cachedCollapsedLength, Math.floor(cursor)));
    },
  };
}

function createComposerCitationVoiceDraft(input: {
  readonly label: string | null;
  readonly composerDraftTarget: Parameters<typeof readComposerDraftPrompt>[0];
  readonly composerDraftTargetKey: string;
  readonly questionAttachmentTarget: string | null;
  readonly questionVoicePersistentDraft: VoiceInputPersistentDraft | undefined;
  readonly openDraftRoute: () => void;
}) {
  const {
    label,
    composerDraftTarget,
    composerDraftTargetKey,
    questionAttachmentTarget,
    questionVoicePersistentDraft,
    openDraftRoute,
  } = input;
  if (questionAttachmentTarget) {
    if (!questionVoicePersistentDraft) return undefined;
    return {
      ownerScope: questionAttachmentTarget,
      label,
      readPrompt: questionVoicePersistentDraft.readStoredText,
      commitPrompt: questionVoicePersistentDraft.commitStoredText,
      open: questionVoicePersistentDraft.open,
    };
  }
  return {
    ownerScope: composerDraftTargetKey,
    label,
    readPrompt: () => readComposerDraftPrompt(composerDraftTarget),
    commitPrompt: (nextPrompt: string) => {
      const live = resolveLiveComposerDraftTarget(composerDraftTarget);
      if (live !== null) useComposerDraftStore.getState().setPrompt(live, nextPrompt);
    },
    open: openDraftRoute,
  };
}

/** Of one draft, also after the message box went on to another. */
function citationCommentsIn(target: ComposerThreadTarget): CitationComments {
  const find = (contextId: string) => {
    const live = resolveLiveComposerDraftTarget(target);
    const draft = live && useComposerDraftStore.getState().getComposerDraft(live);
    const comment = draft?.reviewComments.find(
      ({ id }) => reviewCommentContextId(id) === contextId,
    );
    return live && comment ? { live, comment } : null;
  };
  return {
    read: (contextId) => find(contextId)?.comment.text ?? null,
    save: (contextId, text) => {
      const found = find(contextId);
      if (!found) return;
      const { live, comment } = found;
      useComposerDraftStore
        .getState()
        .updateReviewComment(live, comment.id, (now) => withReviewCommentText(now, text));
    },
  };
}

export const ChatComposer = memo(function ChatComposer(props: ChatComposerProps) {
  const gt = useGT();
  const m = useMessages();
  const {
    composerDraftTarget,
    environmentId,
    canOperateThread,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    indirectUploadRoute,
    routeKind,
    routeThreadRef,
    draftId,
    multipleModelSelections,
    supportsMultipleModels,
    onMultipleModelSelectionsChange: setMultipleModelSelections,
    activeThreadId,
    activeThread,
    activeThreadRuns,
    readPromptHistory,
    forceExpandedOnMobile,
    projectSelectionRequired,
    phase,
    canInterrupt,
    isSendBusy,
    canResume,
    isRevertingCheckpoint = false,
    sendDisabledReason: externalSendDisabledReason,
    isPreparingWorktree,
    canSteer,
    turnTakesText,
    environmentUnavailable,
    activePendingApproval: incomingPendingApproval,
    pendingApprovals,
    onHeldRequestIdsChange,
    pendingUserInputs: incomingPendingUserInputs,
    activePendingUserInput: incomingActiveUserInput,
    activePendingIsResponding,
    respondingRequestIds,
    runtimeMode,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    activeProjectDefaultModelSelection,
    activeThreadModelSelection,
    reportedModelSelection,
    activeProjectId,
    projectName,
    compactThreadUnavailable,
    compactDisabled,
    resolvedTheme,
    settings,
    keybindings,
    getShortcutContext,
    terminalOpen,
    gitCwd,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    onComposerOverlayHeightChange,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    onPageScrollKeyDown,
    onPageScrollKeyUp,
    onPageScrollRelease,
    onCompactContext,
    onSend,
    onSteerNextQueuedMessage,
    threadOwesWork,
    captureDetachedSend,
    onResume,
    onInterrupt,
    onSelectActivePendingUserInputOption,
    onNoteActivePendingUserInputOption,
    onDismissActivePendingUserInput,
    onTogglePendingUserInput,
    onPreviousActivePendingUserInputQuestion,
    onShowActivePendingUserInputQuestion,
    onChangeActivePendingUserInputCustomAnswer,
    onProviderModelSelect,
    onOpenProviderSetup,
    getModelDisabledReason,
    handleRuntimeModeChange,
    focusComposer,
    scheduleComposerFocus,
    setThreadError,
    onExpandImage,
    onFileOpen,
    editingQueuedAttachments,
    removedEditingQueuedAttachments,
    onRemoveEditingQueuedAttachment,
    onRestoreEditingQueuedAttachment,
    canMoveEditingQueuedMessageToStash,
    onMoveEditingQueuedMessageToStash,
  } = props;
  const {
    activePendingProgress,
    activePendingResolvedAnswers,
    activePendingDraftAnswers,
    activePendingQuestionIndex,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId,
    activePendingUserInput: incomingActiveUserInput,
    supportsQuestionAttachments,
  });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  const {
    heldRequestIds,
    onDraftChange: onTypingGuardDraftChange,
    onFocus: onTypingGuardFocus,
    onBlur: onTypingGuardBlur,
    onSend: onTypingGuardSend,
  } = useComposerTypingGuard(
    composerDraftTargetKey,
    pendingApprovals.map((request) => request.requestId),
  );
  // A layout effect so the timeline never paints a held approval as answerable.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes held requests to the timeline without lifting per-keystroke typing state
  useLayoutEffect(() => {
    onHeldRequestIdsChange(heldRequestIds);
  }, [heldRequestIds, onHeldRequestIdsChange]);
  const activePendingApproval =
    incomingPendingApproval && !heldRequestIds.has(incomingPendingApproval.requestId)
      ? incomingPendingApproval
      : null;
  const pendingUserInputs = incomingActiveUserInput === null ? [] : [incomingActiveUserInput];
  const isLiteralPendingAnswer = activePendingProgress?.activeQuestion?.initialAnswer !== undefined;
  const isEditingQueuedMessage = editingQueuedAttachments !== null;
  const applyThreadModelPick = useApplyThreadModelPick();
  const composerDraft = useShownComposerDraft(composerDraftTarget);
  const composerDraftTargetKeyRef = useRef("");
  const committedComposerDraftTargetRef = useRef(composerDraftTarget);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed draft target to refs read by async handlers
  useLayoutEffect(() => {
    composerDraftTargetKeyRef.current = composerDraftTargetKey;
    committedComposerDraftTargetRef.current = composerDraftTarget;
  });
  const questionAttachmentTarget =
    pendingUserInputs[0] && activePendingProgress?.activeQuestion
      ? questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          pendingUserInputs[0].requestId,
          activePendingProgress.activeQuestion.id,
        )
      : null;
  const queuedEditOwnsComposer =
    questionAttachmentTarget === null && pendingUserInputs.length === 0;
  const activeEditingQueuedAttachments = queuedEditOwnsComposer ? editingQueuedAttachments : null;
  const queuedTiles = activeEditingQueuedAttachments?.filter(
    ({ attachment, contextIds }) =>
      !contextIds?.length ||
      !isQueuedFileAttachment(attachment) ||
      voiceMessageDuration(attachment) === null,
  );
  const activeRemovedEditingQueuedAttachments = queuedEditOwnsComposer
    ? removedEditingQueuedAttachments
    : undefined;
  const attachmentDraftTarget = questionAttachmentTarget ?? composerDraftTarget;
  const attachmentDraft = useComposerThreadDraft(attachmentDraftTarget);
  const questionTakesSnapShots =
    supportsQuestionAttachments &&
    activePendingProgress?.activeQuestion?.allowCustomAnswer !== false &&
    !activePendingIsResponding;
  const questionRequest = pendingUserInputs[0];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open question request so off-screen voice commits ignore requests resolved afterward
  useLayoutEffect(() => {
    if (!activeThreadId || !questionRequest) return;
    trackPendingUserInputRequest(
      environmentId,
      activeThreadId,
      questionRequest.requestId,
      questionRequest.questions,
    );
  }, [activeThreadId, environmentId, questionRequest]);
  // Publish eligibility before async captures can observe a question the UI has already closed.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open question's attachment draft in the module tracker before async captures read it
  useLayoutEffect(() => {
    if (!questionAttachmentTarget || !questionRequest || !questionTakesSnapShots) return;
    return trackOpenQuestionAttachmentDraft(routeThreadRef, {
      draftId: questionAttachmentTarget,
      requestKeys: questionRequest.questions.map((question) =>
        questionAttachmentDraftId(
          environmentId,
          activeThreadId!,
          questionRequest.requestId,
          question.id,
        ),
      ),
    });
  }, [
    activeThreadId,
    environmentId,
    questionAttachmentTarget,
    questionRequest,
    questionTakesSnapShots,
    routeThreadRef,
  ]);
  const attachmentTargetKey = composerTargetKey(attachmentDraftTarget);
  // Reject async imports after a draft switch.
  const attachmentTargetKeyRef = useRef(attachmentTargetKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed attachment target key to a ref so async imports reject after a draft switch
  useLayoutEffect(() => {
    attachmentTargetKeyRef.current = attachmentTargetKey;
  });
  const composerMountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks unmount so an awaited folder conversion cannot write into ChatView's reused promptRef
  useLayoutEffect(() => {
    composerMountedRef.current = true;
    return () => {
      composerMountedRef.current = false;
    };
  }, []);
  const questionPreparations = useQuestionAttachmentPreparation((state) => state.counts);
  const prompt = composerDraft.prompt;
  const composerImages = attachmentDraft.images;
  const composerFiles = attachmentDraft.files;
  const inlineFileIdSet = (() => {
    if (questionAttachmentTarget || composerFiles.length === 0) return new Set<string>();
    const contextIds = new Set(draftContextIds(prompt, composerDraft.reviewComments));
    return new Set(
      composerFiles
        .filter((file) => contextIds.has(toKindScopedComposerContextId("file", file.id)))
        .map((file) => file.id),
    );
  })();
  const composerVideos = composerFiles.filter((file) =>
    isPreviewableComposerVideo(file, environmentId),
  );
  const composerOtherFiles = composerOtherFilesForPresentation(
    composerFiles,
    environmentId,
    inlineFileIdSet,
  );
  const composerTerminalContexts = composerDraft.terminalContexts;
  const composerPreviewAnnotations = composerDraft.previewAnnotations;
  const composerReviewComments = composerDraft.reviewComments;
  const composerThreadContexts = attachmentDraft.threadContexts;
  const composerEnvironmentContexts = composerDraft.environmentContexts;
  const {
    pendingSnapShotAnimations,
    pendingSnapShotIds,
    uncommittedSnapShotIds,
    standaloneComposerImages,
  } = useComposerImageGroups(attachmentDraftTarget, composerImages, composerPreviewAnnotations);
  const allPreparingComposerImages = usePreparingComposerImages(attachmentTargetKey);
  const preparingComposerImages = useShownPreparingComposerImages(attachmentTargetKey);
  // A message send waits for these itself; an answer waits in the composer below.
  const messageHasPreparingImages =
    questionAttachmentTarget === null && allPreparingComposerImages.length > 0;
  const composerSendHeld = useComposerSendHeld(composerDraftTargetKey);
  const cancelHeldSend = () => cancelHeldComposerSend(composerDraftTargetKey);
  const handleMultipleModelSelectionsChangeStable = useStableCallback(
    (next: React.SetStateAction<ReadonlyArray<ModelSelection> | null>) => {
      cancelHeldSend();
      setMultipleModelSelections(next);
    },
  );
  const nonPersistedComposerImageIds = attachmentDraft.nonPersistedImageIds;
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const openPrLink = useOpenPrLink(routeThreadRef);
  const openLink = useOpenLink(routeThreadRef);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const previewFile = composerFiles.find((file) => file.id === previewFileId);
  const expandComposerImage = (imageId: string) => {
    const preview =
      buildExpandedImagePreview(
        composerImages,
        imageId,
        copyComposerSnapshotStable,
        saveComposerImageEditStable,
      ) ??
      buildExpandedImagePreview(
        (activeEditingQueuedAttachments ?? []).flatMap(({ attachment, url }) =>
          isQueuedImageAttachment(attachment) && url ? [{ ...attachment, previewUrl: url }] : [],
        ),
        imageId,
      );
    if (preview) onExpandImage(preview);
  };
  const composerContextActionsBase = {
    environmentId,
    cwd: gitCwd ?? undefined,
    projectId: activeProjectId ?? undefined,
    openFile: (fileId: string) => {
      if (composerFiles.some((file) => file.id === fileId)) {
        setPreviewFileId(fileId);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (queuedFile && isQueuedFileAttachment(queuedFile)) onFileOpen(queuedFile);
    },
    // Without it a failed file's name keeps opening its preview, as it did before the retry.
    ...(canOperateThread
      ? {
          retryFileUpload: (fileId: string) => {
            const file = composerFiles.find((candidate) => candidate.id === fileId);
            if (!file) return;
            retryAttachmentUpload({
              environmentId,
              image: file,
              draftTarget: attachmentDraftTarget,
            });
          },
        }
      : {}),
    openLink: (event: React.MouseEvent<HTMLElement>, url: string) => {
      void openLink(url, { event }).catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`Could not open the link`,
          description: thrownErrorMessage(error, m) ?? gt`The request failed.`,
        });
      });
    },
    openMention: (path: string, line?: number) =>
      useRightPanelStore.getState().openFile(routeThreadRef, path, line),
    expandVideo: (fileId: string) => {
      const file = composerFiles.find((candidate) => candidate.id === fileId);
      if (file && isVideoAttachment(file)) {
        const localPreview = buildExpandedImagePreview([file], file.id);
        if (localPreview) {
          onExpandImage(localPreview);
          return;
        }
        if (file.uploadedAttachmentId === undefined || file.uploadEnvironmentId !== environmentId) {
          return;
        }
        const persistedPreview = buildAttachmentVideoPreview(environmentId, {
          type: "file",
          id: file.uploadedAttachmentId,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        if (persistedPreview) onExpandImage(persistedPreview);
        return;
      }
      const queuedFile = activeEditingQueuedAttachments?.find(
        ({ attachment }) => isQueuedFileAttachment(attachment) && attachment.id === fileId,
      )?.attachment;
      if (!queuedFile || !isQueuedFileAttachment(queuedFile) || !isVideoAttachment(queuedFile)) {
        return;
      }
      const persistedPreview = buildAttachmentVideoPreview(environmentId, queuedFile);
      if (persistedPreview) onExpandImage(persistedPreview);
    },
    openPullRequest: (event: React.MouseEvent<HTMLElement>, url: string) => {
      openPrLink(event, url);
    },
  };
  const composerContextRecords = composerContextRecordsFromDraft({
    terminalContexts: composerTerminalContexts,
    reviewComments: composerReviewComments,
    previewAnnotations: composerPreviewAnnotations,
    threadContexts: composerThreadContexts,
    environmentContexts: composerEnvironmentContexts,
    images: composerImages,
    preparingImages: allPreparingComposerImages,
    files: composerFiles,
    existingAttachments: activeEditingQueuedAttachments ?? undefined,
    environmentId,
    uploadsByImageId,
  });
  const needsReattachFileCount = composerFiles.filter(composerFileNeedsReattach).length;
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const fileCapabilityBlockReason = fileAttachmentCapabilityBlockReason(
    {
      files: composerFiles,
      environmentId,
      attachmentUploadsCapabilityKnown,
      supportsAttachmentUploads,
      maxFileAttachmentBytes,
      indirectRoute: indirectUploadRoute,
    },
    m,
  );
  const [keys, setPendingKeys] = usePendingKeys(composerDraftTargetKey, attachmentTargetKey);
  const [addingSecret, setAddingSecret] = useState<{
    readonly targetKey: string;
    readonly takenNames: readonly string[];
    readonly insertAt: { readonly prompt: string; readonly at: number };
  } | null>(null);
  // The dialog belongs to the draft it opened for; switching threads or to a question's draft closes it.
  if (addingSecret !== null && addingSecret.targetKey !== attachmentTargetKey) {
    setAddingSecret(null);
  }
  /** `at` is where the key goes: the caret, or where `/secret` was typed. */
  const startAddingSecret = (at: number) =>
    setAddingSecret({
      targetKey: attachmentTargetKey,
      takenNames: [
        ...pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
        ...keys.map((key) => key.name),
      ],
      insertAt: { prompt: promptRef.current, at },
    });
  const savedNames = keys.length
    ? pastedSecretReferenceFiles(activePendingProgress?.customAnswer ?? prompt).map(
        (ref) => ref.name,
      )
    : [];
  const names = new Set(savedNames);
  const duplicateNames = keys.some((key) => {
    if (names.has(key.name)) return true;
    names.add(key.name);
    return false;
  });
  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const permitted = useAtomValue(serverEnvironment.storePastedSecret.permissionAtom(environmentId));
  const canStorePastedSecrets = canOperateThread && permitted && supportsPastedSecretFiles;
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const [savingKeys, setSavingKeys] = useState(false);
  const savingRef = useRef(false);
  const attachmentBlockReason =
    (keys.length
      ? duplicateNames
        ? gt`Resolve duplicate key names before sending.`
        : gt`Secure or remove pending keys before sending.`
      : null) ??
    (questionAttachmentTarget &&
    !supportsQuestionAttachments &&
    (composerImages.length > 0 || composerFiles.length > 0)
      ? gt`Update this server to send files with question answers`
      : null) ??
    fileCapabilityBlockReason ??
    (supportsAttachmentUploads
      ? needsReattachFileCount > 0
        ? needsReattachFileCount === 1
          ? gt`Attach the interrupted file again or remove it`
          : gt`Attach the interrupted files again or remove them`
        : // A plain send waits for its uploads. Answers and approval redirects need them first.
          questionAttachmentTarget ||
            pendingApprovals.some((approval) => !heldRequestIds.has(approval.requestId))
          ? attachmentUploadBlockReason(
              {
                imageIds: [...composerImages, ...composerFiles].map((attachment) => attachment.id),
                uploadsByImageId,
                environmentId,
              },
              m,
            )
          : null
      : null);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const removeComposerDraftImage = useComposerDraftStore((store) => store.removeImage);
  const replaceComposerDraftImageFile = useComposerDraftStore((store) => store.replaceImageFile);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);
  const restoreComposerDraftFileBytes = useComposerDraftStore((store) => store.restoreFileBytes);
  const insertComposerDraftTerminalContext = useComposerDraftStore(
    (store) => store.insertTerminalContext,
  );
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const clearComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.clearPersistedAttachments,
  );
  const syncComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.syncPersistedAttachments,
  );
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);
  const setComposerDraftReplyTo = useComposerDraftStore((store) => store.setReplyTo);
  const navigate = useNavigate();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores saved voice recordings from IndexedDB and starts or releases server attachment uploads as upload capability, limits and draft attachments change
  useEffect(() => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    // In-app recordings keep their bytes in IndexedDB, so a reload restores them instead of asking to reattach.
    for (const file of composerFiles.filter(composerFileNeedsReattach)) {
      void readVoiceRecording(file).then((recovered) => {
        if (!cancelled && recovered) {
          restoreComposerDraftFileBytes(attachmentDraftTarget, file.id, recovered);
        }
      });
    }
    if (!attachmentUploadsCapabilityKnown) {
      return cancel;
    }
    if (!supportsAttachmentUploads) {
      // Reconnect or version skew can hide upload support; retain hydrated uploads.
      for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss([
        ...composerImages,
        ...composerFiles,
      ])) {
        releaseAttachmentUpload(attachment.id);
      }
      return cancel;
    }
    if (!canOperateThread) return cancel;
    const fitsLimit = (file: ComposerFileAttachment) =>
      fileFitsUploadLimit(file, maxFileAttachmentBytes, environmentId);
    const invalidFiles = composerFiles.filter((file) => !fitsLimit(file));
    for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss(invalidFiles)) {
      releaseAttachmentUpload(attachment.id);
    }
    const uploadableFiles = composerFiles.filter(fitsLimit);
    const uploadableAttachments = [...composerImages, ...uploadableFiles];
    for (const attachment of uploadableAttachments) {
      if (attachment.type === "file" && composerFileNeedsReattach(attachment)) {
        continue;
      }
      startAttachmentUpload({
        environmentId,
        image: attachment,
        draftTarget: attachmentDraftTarget,
      });
    }
    return cancel;
  }, [
    attachmentUploadsCapabilityKnown,
    attachmentDraftTarget,
    canOperateThread,
    composerFiles,
    composerImages,
    environmentId,
    maxFileAttachmentBytes,
    restoreComposerDraftFileBytes,
    supportsAttachmentUploads,
  ]);

  const {
    providerInstanceEntries,
    selectedProviderEntry,
    lockedContinuationGroupKey,
    unavailableProviderInstanceId,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions,
    selectedModel,
    composerProviderState,
  } = useComposerProviderModel({
    providerStatuses,
    settings,
    activeProjectId,
    threadRef: composerDraftTarget,
    threadModelSelection: activeThreadModelSelection,
    projectModelSelection: activeProjectDefaultModelSelection,
    promptInjectionState: getComposerPromptInjectionState(prompt),
    threadStarted: threadHasStarted(activeThread),
    candidateInstanceIds: [
      activeThreadModelSelection?.instanceId,
      activeThread?.runtime?.providerInstanceId,
      activeProjectDefaultModelSelection?.instanceId,
    ],
    lockedProvider,
    lockedInstanceId:
      activeThreadModelSelection?.instanceId ?? activeThread?.runtime?.providerInstanceId,
  });
  const noProviderAvailable =
    selectedProviderEntry === undefined && multipleModelSelections === null;
  const providerCatalogPending = noProviderAvailable && !providerCatalogKnown;
  const showProviderUnavailable = noProviderAvailable && !providerCatalogPending;
  const providerSetupInstanceId = noProviderAvailable
    ? (unavailableProviderInstanceId ??
      (lockedProvider === null
        ? providerInstanceEntries.find((entry) => hasProviderSetup(entry.snapshot))?.instanceId
        : undefined))
    : undefined;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  // One object per open, so a late close from an earlier wizard cannot clear a newer one.
  const [addProviderRequest, setAddProviderRequest] = useState<{
    environmentId: EnvironmentId;
  } | null>(null);
  const openAddProvider = useStableCallback(() => setAddProviderRequest({ environmentId }));
  // Called before the derivation below: a hook between it and its uses stops React Compiler
  // from caching the mode options, and the footer then re-renders on every keystroke.
  const managedPolicy = useManagedPolicy(environmentId);
  // Same gate as Settings: a policy that allows no provider leaves nothing to add.
  const canAddProvider =
    canManageProviders && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const runtimeModeLimitsFor = runtimeModeLimitsTarget(
    environmentId,
    draftRuntimeModeLimitsInstance(selectedProviderEntry?.instanceId, multipleModelSelections),
    gitCwd,
  );
  const runtimeModeLimits = useProviderRuntimeModeLimits(runtimeModeLimitsFor);
  const { modes: compatibleRuntimeModes, mode: compatibleRuntimeMode } =
    resolveCompatibleRuntimeMode(
      runtimeMode,
      draftSupportedRuntimeModes(
        selectedProviderEntry?.snapshot.supportedRuntimeModes,
        multipleModelSelections,
        providerStatuses,
      ),
    );
  // Modes above an administrator's ceiling, or that the provider cannot run in this folder,
  // stay listed, disabled with the reason.
  const compatibleRuntimeModeOptions = resolveRuntimeModeOptions(
    compatibleRuntimeModes,
    managedPolicy,
    m,
    runtimeModeLimits,
  );
  // A thread or draft already above the ceiling would be refused; offer the broadest mode left.
  const runtimeModeCeilingDenial = runtimeModeDenial(managedPolicy, compatibleRuntimeMode, m);
  const runtimeModeCeilingFallback =
    runtimeModeCeilingDenial === undefined
      ? undefined
      : clampManagedRuntimeMode(managedPolicy, compatibleRuntimeMode, compatibleRuntimeModes);

  const providerSendBlockReason = getAntigravitySendBlockReason(
    selectedProviderEntry?.snapshot,
    selectedModel,
    m,
  );
  const sendDisabledReason =
    externalSendDisabledReason ??
    (multipleModelSelections?.length === 0 ? gt`Select at least one model.` : null) ??
    (activePendingProgress
      ? attachmentBlockReason
      : (attachmentBlockReason ??
        runtimeModeCeilingDenial ??
        (multipleModelSelections === null ? providerSendBlockReason : null)));
  const isSendDisabled = sendDisabledReason !== null;
  const selectedProviderStatus = selectedProviderEntry?.snapshot ?? null;
  const selectedProviderSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SKILLS;
  const selectedProviderSlashCommands = selectedProviderStatus
    ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, gitCwd)
    : NO_PROVIDER_SLASH_COMMANDS;
  const { refresh: refreshWorkspaceSnapshotOnTyping, scanning: workspaceSkillsScanning } =
    useProviderWorkspaceSnapshotRefresh({
      environmentId,
      gitCwd,
      instanceId: selectedProviderEntry?.instanceId,
    });

  const selectedPromptEffort = composerProviderState.promptEffort;
  const selectedModelOptionsForDispatch = composerProviderState.modelOptionsForDispatch;
  const selectedModelSelection: ModelSelection = createModelSelection(
    selectedInstanceId,
    selectedModel,
    selectedModelOptionsForDispatch,
  );
  const selectedModelForPicker = selectedModel;
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  for (const entry of providerInstanceEntries) {
    modelOptionsByInstance.set(
      entry.instanceId,
      getAppModelOptionsForInstance(
        settings,
        entry,
        entry.instanceId === selectedInstanceId ? selectedModelForPicker : null,
        // The composer only resolves to a hidden model when a started thread keeps its own.
        { keepHiddenSelection: true },
      ),
    );
  }

  const selectedModelForPickerWithCustomFallback = (() => {
    const currentOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
    return currentOptions.some((option) => option.slug === selectedModelForPicker)
      ? selectedModelForPicker
      : (normalizeModelSlug(selectedModelForPicker, selectedProvider) ?? selectedModelForPicker);
  })();

  const [composerCursor, setComposerCursor] = useState(() => {
    const value = isLiteralPendingAnswer ? (activePendingProgress?.customAnswer ?? prompt) : prompt;
    return collapseExpandedComposerCursor(value, value.length, isLiteralPendingAnswer);
  });
  const [promptCursorClamper] = useState(createPromptCursorClamper);
  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    editTrigger: editComposerTrigger,
    followCaret: followComposerCaret,
    resolveTrigger: resolveComposerTrigger,
    settleTrigger: settleComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
    resetTrigger: resetComposerTrigger,
  } = useComposerTriggerState(() =>
    isLiteralPendingAnswer ? null : detectComposerTrigger(prompt, prompt.length),
  );
  const [composerHighlightedItemId, setComposerHighlightedItemId] = useState<string | null>(null);
  const composerSuggestionId = useId();
  const composerSuggestionListId = `${composerSuggestionId}-${encodeURIComponent(draftId ?? activeThreadId ?? "new")}-suggestions`;
  const promptHistoryPositionRef = useRef<{
    targetKey: string;
    position: ComposerPromptHistoryPosition;
  } | null>(null);
  const pendingPromptHistoryRef = useRef<{ targetKey: string } | null>(null);
  const [composerHighlightedSearchKey, setComposerHighlightedSearchKey] = useState<string | null>(
    null,
  );
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  const [isComposerPrimaryActionsCompact, setIsComposerPrimaryActionsCompact] = useState(false);
  const [isComposerModelPickerOpen, setIsComposerModelPickerOpen] = useState(false);
  const isMobileViewport = useMediaQuery("max-sm");
  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const hasSoftwareKeyboard = useHasSoftwareKeyboard();
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [composerSubmissionError, setComposerSubmissionError] = useState<string | null>(null);
  const [composerMenuAnchor, setComposerMenuAnchor] = useState<HTMLDivElement | null>(null);
  const [hasWrappedPrompt, observeWrappedPrompt] = useComposerMultilinePrompt();
  const hasMultilinePrompt = prompt.includes("\n") || hasWrappedPrompt;
  // A pending question stays expanded: its card moves into the banner dock,
  // so collapsing would leave the surface empty and squashed beneath it.
  const isComposerCollapsedMobile =
    isMobileViewport &&
    keys.length === 0 &&
    !forceExpandedOnMobile &&
    !isComposerFocused &&
    !hasMultilinePrompt &&
    pendingUserInputs.length === 0;

  const composerEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const footerStopRef = useRef<ComposerStopHandle>(null);
  const collapsedStopRef = useRef<ComposerStopHandle>(null);
  const pasteAsTextShortcutUntilRef = useRef(0);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerAttachInputRef = useRef<HTMLInputElement>(null);
  const showsComposerFormatBar = useShowsComposerFormatBar();
  const [noteTarget, setNoteTarget] = useState<OptionNoteTarget | null>(null);
  const closeNoteTarget = (note: OptionNoteTarget) =>
    setNoteTarget((current) => (current === note ? null : current));
  const plainMessageActions = usePlainMessageActions();
  const [formattedEditor, setFormattedEditor] = useState<Editor | null>(null);
  const composerSurfaceRef = useRef<HTMLDivElement>(null);
  /** Where the large view of a question shows the message box, which is then its answer box. */
  const [answerSlot, setAnswerSlot] = useState<HTMLElement | null>(null);
  const chatKey = useChatCanvas()?.chatKey ?? "";
  const boxKey =
    answerSlot === null
      ? composerBoxKey(chatKey, incomingActiveUserInput !== null)
      : QUESTION_WINDOW_BOX;
  const chosenHeight = useComposerHeight(boxKey);
  const isInComposer = (node: EventTarget | null) =>
    node instanceof Node &&
    (composerFormRef.current?.contains(node) === true ||
      composerSurfaceRef.current?.contains(node) === true);
  const isInComposerStable = useStableCallback(isInComposer);
  const providerInputRejectedRef = useRef(false);
  const composerSelectLockRef = useRef(false);
  const composerMenuItemsRef = useRef<ComposerCommandItem[]>([]);
  const activeComposerMenuItemRef = useRef<ComposerCommandItem | null>(null);
  const composerBlurFrameRef = useRef<number | null>(null);
  const mobileComposerExpandFrameRef = useRef<number | null>(null);
  const mobileComposerExpandReleaseFrameRef = useRef<number | null>(null);
  const mobileComposerExpandInFlightRef = useRef(false);
  const pendingThreadImportsRef = useRef<Map<string, number>>(new Map());
  const isRevertingCheckpointRef = useRef(isRevertingCheckpoint);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed checkpoint revert flag to a ref read by async handlers
  useLayoutEffect(() => {
    isRevertingCheckpointRef.current = isRevertingCheckpoint;
  });

  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  // The window that shows this composer: a thread pop-out's keys and focus are its own.
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to keydown, window blur and the desktop paste-as-text event to arm plain-text paste
  useEffect(() => {
    // A background composer listens on its own form, so it never hears the main composer's keys.
    const target: EventTarget | null = backgroundThread ? composerFormRef.current : view;
    if (target === null) return;
    const armPasteAsTextShortcut = () => {
      // Electron's menu action can precede paste; browsers deliver keydown first.
      pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
    };
    const onKeyDown = (event: Event) => {
      // A thread pop-out's keys are `KeyboardEvent`s of its own window.
      const formWindow = composerFormRef.current?.ownerDocument.defaultView ?? window;
      if (
        event instanceof formWindow.KeyboardEvent &&
        isInComposerStable(event.target) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        armPasteAsTextShortcut();
      }
    };
    const onBlur = () => {
      pasteAsTextShortcutUntilRef.current = 0;
    };
    const onDesktopPasteAsText = () => {
      const activeElement = view.document.activeElement;
      const blocksPasteToFocus =
        activeElement instanceof Element &&
        activeElement.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"]',
        ) !== null;
      // A background composer takes no paste-to-focus, so it arms only for its own focus.
      if (
        isInComposerStable(activeElement) ||
        (!blocksPasteToFocus && !backgroundThread && !isPreviewFocused(view.document))
      ) {
        armPasteAsTextShortcut();
      }
    };
    target.addEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
    target.addEventListener("keydown", onKeyDown, true);
    // An arm lasts a second, so a background composer can skip the window blur reset.
    if (!backgroundThread) view.addEventListener("blur", onBlur);
    return () => {
      target.removeEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
      target.removeEventListener("keydown", onKeyDown, true);
      view.removeEventListener("blur", onBlur);
    };
  }, [backgroundThread, isInComposerStable, view]);

  const composerSendState = deriveComposerSendState({
    prompt,
    imageCount: composerImages.length + composerFiles.length,
    existingAttachmentCount: editingQueuedAttachments?.length ?? 0,
    terminalContexts: composerTerminalContexts,
    elementContextCount:
      composerPreviewAnnotations.length +
      composerReviewComments.length +
      composerThreadContexts.length +
      composerEnvironmentContexts.length,
  });
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const slashCommandAtPromptStart =
    composerTrigger?.kind === "slash-command" &&
    isTriggerAtPromptStart(
      activePendingProgress ? activePendingProgress.customAnswer : prompt,
      composerTrigger,
    );
  const compactSlashCommandAvailable =
    composerTrigger?.kind === "slash-command" &&
    !compactThreadUnavailable &&
    prompt.slice(composerTrigger.rangeEnd).trim() === "" &&
    composerImages.length + composerFiles.length === 0 &&
    composerDraft.persistedAttachments.length === 0 &&
    composerTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0;
  const pictureNumbers = useComposerPictureNumbers(attachmentDraftTarget, [
    ...(activeEditingQueuedAttachments ?? []).flatMap(({ attachment, contextIds }) =>
      isQueuedImageAttachment(attachment)
        ? [{ id: attachment.id, source: attachment.source, contextIds: contextIds ?? [] }]
        : [],
    ),
    ...standaloneComposerImages,
    ...preparingComposerImages,
  ]);
  const mentionablePictures = (text: string): MentionablePicture[] => {
    const labels = new Map(
      [prompt, text, ...composerDraft.reviewComments.map((comment) => comment.text)]
        .flatMap((named) => collectNamedContextReferences(named))
        .map(({ contextId, label }) => [contextId, label]),
    );
    const pictures = [
      ...(activeEditingQueuedAttachments ?? []).flatMap(({ attachment, url, contextIds }) =>
        isQueuedImageAttachment(attachment) && contextIds?.[0]
          ? [{ ...attachment, contextId: contextIds[0], file: null, previewUrl: url ?? "" }]
          : [],
      ),
      ...[...standaloneComposerImages, ...preparingComposerImages].map((image) => ({
        ...image,
        contextId: toKindScopedComposerContextId("image", image.id),
        previewUrl: "",
      })),
    ];
    return pictures.map(({ id, name, contextId, file, previewUrl }, index) => {
      const number = pictureNumbers.size > 0 ? pictureNumbers.get(id) : index + 1;
      const label = labels.get(contextId) ?? imageContextReference({ id, name }, number).label;
      return {
        reference: { kind: "image", contextId, label },
        number,
        fileName: name,
        file,
        previewUrl,
      };
    });
  };
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const mentionSearch: NoteMentionTools["search"] = {
    environmentId,
    linkedEnvironments,
    gitCwd,
    activeThreadId,
    activeProjectId,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests,
    sideChatAvailable: props.sideChatAvailable === true,
    sideChatDisabledReason: props.sideChatDisabledReason ?? null,
    forkAvailable: props.onForkLatest !== undefined,
    secretAvailable: canStorePastedSecrets,
    freshSessionAvailable: props.onFreshSession !== undefined,
    compactSlashCommandAvailable,
    slashCommandAtPromptStart,
    selectedProvider,
    selectedProviderSkills,
    selectedProviderSlashCommands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning,
    questionAttachmentTarget,
    answersQuestion: activePendingProgress !== null,
    modelMentions: { instanceEntries: providerInstanceEntries, modelOptionsByInstance },
  };
  const {
    items: composerMenuItems,
    settledTrigger: settledComposerTrigger,
    isLoading: isComposerMenuLoading,
    emptyState: composerMenuEmptyState,
    mentionFilterRow,
  } = useComposerMenuItems({
    ...mentionSearch,
    composerTrigger,
    selectedProviderSkills:
      composerTrigger &&
      (activePendingProgress?.customAnswer ?? prompt)[composerTrigger.rangeStart] === ":"
        ? selectedProviderSkills.filter(providerSkillHasFile)
        : selectedProviderSkills,
    pictures:
      composerTriggerKind !== "path" || isLiteralPendingAnswer
        ? []
        : mentionablePictures(activePendingProgress?.customAnswer ?? prompt),
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- search results from the server decide whether text typed past a space is still a name
  useLayoutEffect(() => {
    if (settledComposerTrigger !== composerTrigger) {
      settleComposerTrigger(composerTrigger, settledComposerTrigger);
    }
  });
  const composerMenuOpen = isComposerMenuShown(composerTrigger, composerMenuItems.length);
  const composerMenuSearchKey = composerTrigger
    ? `${composerSuggestionListId}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const activeComposerMenuItemId = resolveComposerMenuActiveItemId({
    items: composerMenuItems,
    highlightedItemId: composerHighlightedItemId,
    currentSearchKey: composerMenuSearchKey,
    highlightedSearchKey: composerHighlightedSearchKey,
  });
  const activeComposerMenuItem =
    composerMenuItems.find((item) => item.id === activeComposerMenuItemId) ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed composer menu state to refs read by editor key handlers
  useLayoutEffect(() => {
    composerMenuItemsRef.current = composerMenuItems;
    activeComposerMenuItemRef.current = activeComposerMenuItem;
  });

  const isComposerApprovalState = activePendingApproval !== null;
  // A send declines the approvals shown here to redirect the agent, so it steers the waiting
  // turn instead of queueing behind it. Approvals the typing guard holds stay unseen and pending.
  const followUpBehavior = pendingApprovals.some(
    (approval) => !heldRequestIds.has(approval.requestId),
  )
    ? "steer"
    : settings.followUpBehavior;
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const isChoiceOnlyPendingQuestion =
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const showComposerTopDrawer = incomingPendingUserInputs.length > 0;
  const showCollapsedMobilePromptRow = isComposerCollapsedMobile;
  const showComposerAttachAction =
    fileStagingLimit !== null &&
    (!activePendingProgress ||
      (supportsQuestionAttachments &&
        activePendingProgress.activeQuestion?.allowCustomAnswer !== false));
  const composerFooterHasWideActions = activePendingProgress !== null;

  const editPromptFromTraits = (edit: (prompt: string) => string) => {
    const currentPrompt = getComposerDraft(composerDraftTarget)?.prompt ?? "";
    const nextPrompt = edit(currentPrompt);
    if (nextPrompt === currentPrompt) return;
    if (nextPrompt === promptRef.current) {
      scheduleComposerFocus();
      return;
    }
    promptRef.current = nextPrompt;
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    const nextCursor = collapseExpandedComposerCursor(nextPrompt, nextPrompt.length);
    setComposerCursor(nextCursor);
    setComposerTrigger(detectComposerTrigger(nextPrompt, nextPrompt.length));
    scheduleComposerFocus();
  };
  const editPromptFromTraitsStable = useStableCallback(editPromptFromTraits);
  const promptUltrathink = readPromptUltrathink(prompt);

  const [inlineRestingControlsHost, setInlineRestingControlsHost] = useState<HTMLDivElement | null>(
    null,
  );
  const {
    controlsRef: restingComposerControlsRef,
    attachControls: attachRestingComposerControls,
    hiddenBlockCount: restingControlsHiddenBlockCount,
    iconOnlyBlockCount: restingControlsIconOnlyBlockCount,
    controlsVisible: restingControlsVisible,
  } = useRestingComposerControlsLayout(inlineRestingControlsHost);
  const {
    attachControls: attachExpandedComposerControls,
    hiddenBlockCount: expandedControlsHiddenBlockCount,
    iconOnlyBlockCount: expandedControlsIconOnlyBlockCount,
  } = useRestingComposerControlsLayout(null, true);
  const hasMessageToSend = composerSendState.hasSendableContent || messageHasPreparingImages;
  const showResumeAction =
    canResume &&
    !composerDraftHasUserContent(composerDraft) &&
    !messageHasPreparingImages &&
    !isEditingQueuedMessage;
  const collapsedComposerPrimaryActionDisabled =
    phase === "running" ||
    isSendBusy ||
    composerSendHeld ||
    isSendDisabled ||
    noProviderAvailable ||
    projectSelectionRequired ||
    environmentUnavailable !== null ||
    (!hasMessageToSend && !showResumeAction);
  const collapsedComposerPrimaryActionLabel = composerSendHeld
    ? gt`Sending when ready`
    : showResumeAction
      ? gt`Resume thread`
      : props.resumeCompactionTokens !== null && !props.keepFullHistory
        ? gt`Open composer to compact and send`
        : gt`Send message`;
  const showMobilePendingAnswerActions =
    isMobileViewport && !isComposerCollapsedMobile && activePendingProgress !== null;

  const setPrompt = (nextPrompt: string) => {
    setComposerDraftPrompt(composerDraftTarget, nextPrompt);
  };

  const addComposerImage = (image: ComposerImageAttachment, addition?: AttachmentAddition) =>
    addComposerDraftImages(attachmentDraftTarget, [image], addition ? { addition } : undefined);

  const addComposerImagesToDraft = (
    images: ComposerImageAttachment[],
    addition?: AttachmentAddition,
  ) => addComposerDraftImages(attachmentDraftTarget, images, addition ? { addition } : undefined);

  const addComposerFilesToDraft = (
    files: ComposerFileAttachment[],
    options?: {
      readonly allowDuplicates?: boolean;
      readonly addition?: AttachmentAddition;
      readonly appendReference?: boolean;
    },
  ) =>
    addComposerDraftFiles(attachmentDraftTarget, files, {
      ...options,
      appendReference: questionAttachmentTarget === null && options?.appendReference !== false,
    });

  const optionNotes = activePendingProgress?.activeDraft?.optionNotes ?? NO_OPTION_NOTES;
  const contextIdsInNotes = Object.values(optionNotes).flatMap(({ text }) =>
    collectInlineContextIds(text),
  );
  /** What the text names, and the saved comments on the files and update pages it cites. */
  const readSavedContextIds = (text: string) => {
    if (isLiteralPendingAnswer) return [];
    const comments = new Map(
      [
        ...retainedContextPayloads.reviewComments.values(),
        ...(getComposerDraft(composerDraftTarget)?.reviewComments ?? []),
      ].map((comment) => [comment.id, comment]),
    );
    return draftContextIds(text, [...comments.values()]);
  };
  /** What an open comment on a quote names, which its citation gets when it is saved. */
  const readCommentContextIds = () =>
    (noteTarget?.ownBar && noteTarget.editorRef.current?.readSnapshot().contextIds) || [];
  /** As they are now: a picture that was just put in a note is not drawn yet. */
  const readOptionNotes = () => {
    const question = activePendingProgress?.activeQuestion;
    const request = pendingUserInputs[0];
    if (!question || !request || !activeThreadId) return NO_OPTION_NOTES;
    const key = questionDraftKey(environmentId, activeThreadId, request.requestId);
    return (
      usePendingUserInputAnswers.getState()[key]?.[question.id]?.optionNotes ?? NO_OPTION_NOTES
    );
  };
  /** An answer and its notes are no prompt of its draft, so a label goes from here. */
  const removeLabelInNotes = (contextId: string) => {
    const question = activePendingProgress?.activeQuestion;
    if (!questionAttachmentTarget || !question) return;
    Object.entries(readOptionNotes()).forEach(([optionValue, { text }]) => {
      const { prompt: note } = removeInlineContextReference(text, contextId);
      if (note !== text) onNoteActivePendingUserInputOption(question.id, optionValue, note);
    });
  };
  const removeComposerImageFromDraft = (imageId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    releaseAttachmentUpload(imageId);
    takePicture(attachmentDraftTarget, imageId);
    const question = activePendingProgress?.activeQuestion;
    if (!questionAttachmentTarget || !question) return;
    const contextId = toKindScopedComposerContextId("image", imageId);
    removeLabelInNotes(contextId);
    const { prompt: answer } = removeInlineContextReference(promptRef.current, contextId);
    if (answer === promptRef.current) return;
    onChangeActivePendingUserInputCustomAnswer(
      question.id,
      answer,
      answer.length,
      answer.length,
      false,
    );
  };

  const removeComposerFileFromDraft = (fileId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    // Hydrated uploads use persisted attachment ids, not queue keys.
    const file = composerFilesRef.current.find((candidate) => candidate.id === fileId);
    if (file) {
      releaseDraftAttachment(file);
    } else {
      releaseAttachmentUpload(fileId);
    }
    removeComposerDraftFile(attachmentDraftTarget, fileId);
  };
  // What the user removes beside the text goes through the text, so undo brings it back there.
  const removeComposerFile = (fileId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    const contextId = toKindScopedComposerContextId("file", fileId);
    if (!composerEditorRef.current?.removeLabels([contextId])) removeComposerFileFromDraft(fileId);
  };
  const removePicture = (contextIds: ReadonlyArray<string>, pictureId: string) => {
    if (questionAttachmentTarget && activePendingIsResponding) return;
    contextIds.forEach(removeLabelInNotes);
    if (composerEditorRef.current?.removeLabels(contextIds, pictureId)) return;
    onMovePicturesStable({ pictureIds: [pictureId], joins: false });
  };
  const removeComposerImage = (imageId: string) => {
    const contextId = toKindScopedComposerContextId("image", imageId);
    removePicture([contextId], contextId);
  };
  const removeQueuedAttachment = (attachmentId: string) => {
    const entry = queuedAttachmentBindings.find(({ attachment }) => attachment.id === attachmentId);
    if (!entry || !isQueuedImageAttachment(entry.attachment)) {
      onRemoveEditingQueuedAttachment(attachmentId);
      return;
    }
    removePicture(entry.contextIds, entry.contextIds[0] ?? attachmentId);
  };

  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.addPreviewAnnotation,
  );
  const addComposerDraftThreadContexts = useComposerDraftStore((store) => store.addThreadContexts);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const addComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.addEnvironmentContexts,
  );
  const setComposerDraftEnvironmentContexts = useComposerDraftStore(
    (store) => store.setEnvironmentContexts,
  );
  const cutTakesPictures =
    settings.composerCutTakesAttachments && settings.composerCutTakesPictures;
  const cutTakes = {
    named: cutTakesPictures && settings.composerCutTakesNamedPictures,
    unnamed: cutTakesPictures && settings.composerCutTakesUnnamedPictures,
  };
  const queuedAttachmentBindings = (activeEditingQueuedAttachments ?? []).map(
    ({ attachment, contextIds }) => ({ attachment, contextIds: contextIds ?? [] }),
  );
  const buildContextClipboardFragment = (
    contextIds: ReadonlyArray<string>,
    everything = false,
  ): string | null => {
    const wanted = new Set(contextIds);
    for (const comment of composerReviewComments) {
      if (!wanted.has(reviewCommentContextId(comment.id))) continue;
      for (const contextId of collectInlineContextIds(comment.text)) wanted.add(contextId);
    }
    const addsUnnamed = everything && cutTakes.unnamed;
    if (addsUnnamed) {
      for (const image of standaloneComposerImages) {
        const contextId = toKindScopedComposerContextId("image", image.id);
        if (!contextIdsInNotes.includes(contextId)) wanted.add(contextId);
      }
    }
    const copiedFiles = new Map<string, File>();
    for (const annotation of composerPreviewAnnotations) {
      if (
        wanted.has(previewAnnotationContextId(annotation.id)) &&
        composerImages.some((image) => image.id === annotation.id)
      ) {
        wanted.add(toKindScopedComposerContextId("image", annotation.id));
      }
    }
    const records: ComposerContextRecord[] = [
      ...composerTerminalContexts
        .filter((c) => wanted.has(terminalContextReference(c).contextId))
        .map(terminalContextRecord),
      ...composerThreadContexts.filter((record) => wanted.has(record.contextId)),
      ...composerEnvironmentContexts.filter((record) => wanted.has(record.contextId)),
      ...composerReviewComments
        .filter((c) => wanted.has(reviewCommentContextId(c.id)))
        .map(reviewCommentContextRecord),
      ...composerPreviewAnnotations
        .filter((a) => wanted.has(previewAnnotationContextId(a.id)))
        .map((annotation) =>
          previewAnnotationContextRecord(annotation, {
            screenshotContextId: composerImages.some((image) => image.id === annotation.id)
              ? annotation.id
              : undefined,
          }),
        ),
      ...[...composerImages, ...composerFiles]
        .filter((attachment) =>
          wanted.has(toKindScopedComposerContextId(attachment.type, attachment.id)),
        )
        .flatMap((attachment) => {
          const record = copyableAttachmentContextRecord(
            attachment,
            uploadsByImageId[attachment.id],
          );
          if (!record) return [];
          if (attachment.file) copiedFiles.set(record.attachmentId, attachment.file);
          return [record];
        }),
      ...queuedAttachmentBindings.flatMap(({ attachment, contextIds }) => {
        if (!isQueuedImageAttachment(attachment) && !isQueuedFileAttachment(attachment)) return [];
        if (
          addsUnnamed &&
          isQueuedImageAttachment(attachment) &&
          !contextIds.some((contextId) => wanted.has(contextId))
        ) {
          return [attachmentContextRecord({ attachment, attachmentId: attachment.id })];
        }
        return contextIds
          .filter((contextId) => wanted.has(contextId))
          .map((contextId) =>
            attachmentContextRecord({
              attachment,
              attachmentId: attachment.id,
              contextId,
            }),
          );
      }),
    ];
    if (records.length === 0) return null;
    const fragment = encodeComposerContextFragment({
      version: 1,
      source: { environmentId, ...(activeThread ? { threadId: activeThread.id } : {}) },
      records,
    });
    if (fragment) rememberCopiedComposerAttachments(environmentId, copiedFiles);
    return fragment;
  };
  const copyComposerSnapshot = async (imageId: string) => {
    const image = composerImages.find((candidate) => candidate.id === imageId);
    if (!image) throw new Error(gt`Snapshot is no longer available.`);
    const contextId = toKindScopedComposerContextId("image", image.id);
    const fragment = buildContextClipboardFragment([contextId]);
    if (!fragment || !image.previewUrl) throw new Error(gt`The snapshot is not ready to copy.`);
    await copySnapshot(
      image.previewUrl,
      formatComposerContextReference({ kind: "image", contextId, label: image.name }),
      fragment,
    );
  };
  const copyComposerSnapshotStable = useStableCallback(copyComposerSnapshot);
  const saveComposerImageEdit = async (imageId: string, file: File) => {
    if (questionAttachmentTarget && activePendingIsResponding) return null;
    const prepared = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
      resize: readResizeImageAttachments(),
    }).catch(() => null);
    if (!prepared?.ok) return null;
    await readComposerImageBytes(prepared.file);
    // The edited bytes replace the old ones under the same id, so its finished upload is stale.
    releaseAttachmentUpload(imageId);
    if (!replaceComposerDraftImageFile(attachmentDraftTarget, imageId, prepared.file)) return null;
    const stored = getComposerDraft(attachmentDraftTarget)?.images.find(
      (image) => image.id === imageId,
    );
    return stored ? { src: stored.previewUrl, file: stored.file } : null;
  };
  const saveComposerImageEditStable = useStableCallback(saveComposerImageEdit);
  // Stable after the callbacks it reads, so the compiler can cache the actions every chip reads.
  const expandImageStable = useStableCallback(expandComposerImage);
  const buildContextClipboardFragmentStable = useStableCallback(buildContextClipboardFragment);
  const retainedContextPayloads = useRetainedContextPayloads(composerDraftTargetKey);
  const {
    loadThreadTranscript,
    countReservedAttachments,
    countReservedAttachmentsStable,
    importContextRecords,
    importContextFragment,
    importContextFragmentStable,
  } = useComposerContextImport({
    environmentId,
    projectId: activeProjectId,
    linkedEnvironments,
    activeThread,
    activeThreadId,
    composerDraftTarget,
    attachmentDraftTarget,
    attachmentTargetKey,
    questionAttachmentTarget,
    pendingUserInputs,
    composerContextRecords,
    composerImages,
    pendingThreadImportsRef,
    addComposerFilesToDraft,
    readCommentContextIds,
    removedQueuedAttachments: activeRemovedEditingQueuedAttachments,
    onRestoreQueuedAttachment: onRestoreEditingQueuedAttachment,
    retainedPictures: retainedContextPayloads,
  });

  const answeringPendingQuestion = activePendingProgress !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared prompt ref in step with the committed draft prompt for imperative handlers
  useEffect(() => {
    if (isLiteralPendingAnswer) return;
    // A handoff can fill an empty draft after the composer mounted and took focus; its caret
    // belongs after that text, not at the start where the empty draft left it.
    if (!answeringPendingQuestion && promptRef.current === "" && prompt !== "") {
      const { cursor, trigger } = composerStateAtPromptEnd(prompt);
      setComposerCursor(cursor);
      // Text typed in another window with this chat opens its menu there.
      resetComposerTrigger(workingWindow() === view ? trigger : null);
    }
    promptRef.current = prompt;
  }, [
    answeringPendingQuestion,
    isLiteralPendingAnswer,
    prompt,
    promptRef,
    resetComposerTrigger,
    view,
  ]);
  if (!activePendingProgress) {
    const boundedCursor = promptCursorClamper.clamp(prompt, composerCursor);
    if (boundedCursor !== composerCursor) setComposerCursor(boundedCursor);
  }

  if (composerSubmissionError !== null) {
    const nextError = getComposerPromptLengthValidationMessage(prompt, m);
    if (nextError !== composerSubmissionError) {
      setComposerSubmissionError(nextError);
    }
  }

  const providerInputSignature = (promptValue: string) =>
    [
      composerPreviewAnnotations,
      composerReviewComments,
      composerTerminalContexts,
      promptValue,
      selectedModel,
      selectedPromptEffort,
      selectedProvider,
    ] as const;
  const [providerInputSubmissionError, setProviderInputSubmissionError] = useState<{
    readonly message: string;
    readonly inputs: ReturnType<typeof providerInputSignature>;
  } | null>(null);
  if (
    providerInputSubmissionError !== null &&
    providerInputSignature(prompt).some(
      (value, index) => value !== providerInputSubmissionError.inputs[index],
    )
  ) {
    setProviderInputSubmissionError(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared images ref in step with committed draft images for async handlers
  useEffect(() => {
    composerImagesRef.current = composerImages;
  }, [composerImages, composerImagesRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared files ref in step with committed draft files for async handlers
  useEffect(() => {
    composerFilesRef.current = composerFiles;
  }, [composerFiles, composerFilesRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the shared terminal contexts ref in step with committed draft contexts for async handlers
  useEffect(() => {
    composerTerminalContextsRef.current = composerTerminalContexts;
  }, [composerTerminalContexts, composerTerminalContextsRef]);

  // Never stamp the default top-row fallback into state, or stale kept results stick after a new search resolves.
  const keepComposerHighlight =
    composerHighlightedItemId !== null &&
    composerHighlightedSearchKey === composerMenuSearchKey &&
    activeComposerMenuItemId === composerHighlightedItemId;
  if (
    !keepComposerHighlight &&
    (composerHighlightedItemId !== null || composerHighlightedSearchKey !== null)
  ) {
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
  }

  const lastSyncedPendingInputRef = useRef<{
    requestId: string | null;
    questionId: string | null;
  } | null>(null);

  const leftDraftRef = useRef<{ key: string; prompt: string; cursor: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers the message and its caret, which a question that takes the box gives back
  useLayoutEffect(() => {
    if (activePendingProgress || lastSyncedPendingInputRef.current !== null) return;
    leftDraftRef.current = { key: composerDraftTargetKey, prompt, cursor: composerCursor };
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the prompt ref and caret to the end when the pending question or its answer changes externally
  useEffect(() => {
    const nextCustomAnswer = activePendingProgress?.customAnswer;
    if (typeof nextCustomAnswer !== "string") {
      if (lastSyncedPendingInputRef.current !== null) {
        promptRef.current = prompt;
        const { cursor: end, trigger } = composerStateAtPromptEnd(prompt);
        const left = leftDraftRef.current;
        const isAsLeft = left?.key === composerDraftTargetKey && left.prompt === prompt;
        setComposerCursor(isAsLeft ? left.cursor : end);
        resetComposerTrigger(trigger);
      }
      lastSyncedPendingInputRef.current = null;
      return;
    }

    const nextRequestId = activePendingUserInput?.requestId ?? null;
    const nextQuestionId = activePendingProgress?.activeQuestion?.id ?? null;
    const questionChanged =
      lastSyncedPendingInputRef.current?.requestId !== nextRequestId ||
      lastSyncedPendingInputRef.current?.questionId !== nextQuestionId;
    const textChangedExternally = promptRef.current !== nextCustomAnswer;

    lastSyncedPendingInputRef.current = {
      requestId: nextRequestId,
      questionId: nextQuestionId,
    };

    if (!questionChanged && !textChangedExternally) {
      return;
    }

    promptRef.current = nextCustomAnswer;
    const { cursor, trigger } = composerStateAtPromptEnd(nextCustomAnswer, isLiteralPendingAnswer);
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    setComposerHighlightedItemId(null);
  }, [
    activePendingProgress?.customAnswer,
    activePendingProgress?.activeQuestion?.id,
    isLiteralPendingAnswer,
    activePendingUserInput?.requestId,
    composerDraftTargetKey,
    prompt,
    promptRef,
    resetComposerTrigger,
  ]);

  const composerSessionKey = `${draftId ?? ""}:${activeThreadId ?? ""}:${isLiteralPendingAnswer}`;
  const [shownComposerSessionKey, setShownComposerSessionKey] = useState(composerSessionKey);
  if (shownComposerSessionKey !== composerSessionKey) {
    setShownComposerSessionKey(composerSessionKey);
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
    setComposerSubmissionError(null);
    setProviderInputSubmissionError(null);
    const pendingAnswer = activePendingProgress?.customAnswer;
    const { cursor, trigger } = composerStateAtPromptEnd(
      typeof pendingAnswer === "string" ? pendingAnswer : prompt,
      isLiteralPendingAnswer,
    );
    setComposerCursor(cursor);
    resetComposerTrigger(trigger);
    setIsDragOverComposer(false);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes composer form resizes to switch the footer and primary actions between compact layouts
  useLayoutEffect(() => {
    const composerForm = composerFormRef.current;
    if (!composerForm) return;
    const measureCompactLayouts = () => {
      const composerFormWidth = composerForm.clientWidth;
      const options = { hasWideActions: composerFooterHasWideActions };
      setIsComposerPrimaryActionsCompact(
        shouldUseCompactComposerFooter(composerFormWidth, options) &&
          shouldUseCompactComposerPrimaryActions(composerFormWidth, options),
      );
    };

    measureCompactLayouts();
    return observeResize(composerForm, measureCompactLayouts);
  }, [composerFooterHasWideActions]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads draft images as data URLs and persists them to the draft store, dropping stale results on cleanup
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (composerImages.length === 0) {
        clearComposerDraftPersistedAttachments(attachmentDraftTarget);
        return;
      }
      const getPersistedAttachmentsForThread = () =>
        getComposerDraft(attachmentDraftTarget)?.persistedAttachments ?? [];
      try {
        const currentPersistedAttachments = getPersistedAttachmentsForThread();
        const serialized = await serializeComposerImages(
          composerImages,
          currentPersistedAttachments,
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, serialized);
      } catch {
        const currentImageIds = new Set(composerImages.map((image) => image.id));
        const fallbackPersistedAttachments = getPersistedAttachmentsForThread();
        const fallbackPersistedIds: Array<string> = [];
        for (const attachment of fallbackPersistedAttachments) {
          if (currentImageIds.has(attachment.id)) {
            fallbackPersistedIds.push(attachment.id);
          }
        }
        const fallbackPersistedIdSet = new Set(fallbackPersistedIds);
        const fallbackAttachments = fallbackPersistedAttachments.filter((attachment) =>
          fallbackPersistedIdSet.has(attachment.id),
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(attachmentDraftTarget, fallbackAttachments);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    attachmentDraftTarget,
    clearComposerDraftPersistedAttachments,
    composerImages,
    getComposerDraft,
    syncComposerDraftPersistedAttachments,
  ]);

  const picturesIn = (target: ComposerThreadTarget) => {
    const pictures: DraftPicture[] = [...(getComposerDraft(target)?.images ?? [])];
    for (const image of getPreparingComposerImages(composerTargetKey(target)))
      pictures.splice(addedOrderIndex(pictures, image.addition), 0, image);
    return pictures;
  };
  /** The server keeps the upload until it expires: a cut picture can be pasted in another window. */
  const takePicture = (target: ComposerThreadTarget, imageId: string) => {
    const pictures = picturesIn(target);
    const index = pictures.findIndex(({ id }) => id === imageId);
    if (index >= 0) {
      const behind = pictures.slice(index + 1).map(({ id }) => id);
      retainedContextPayloads.attachmentsBehind.set(imageId, new Set(behind));
    }
    const targetKey = composerTargetKey(target);
    const cancelled = removePreparingComposerImages(targetKey, new Set([imageId]), {
      cancelSubmission: true,
    });
    // Its compression finishes in the background and is dropped.
    if (questionAttachmentTarget && cancelled.size > 0)
      changeQuestionAttachmentPreparation(DraftId.make(targetKey), -1);
    removeComposerDraftImage(target, imageId);
    skipPictureToDescribe(imageId);
  };
  /** Its label may stand in a draft, an answer or a note that is no longer on the screen. */
  const dropPicture = (target: ComposerThreadTarget, { id, name }: PreparingComposerImage) => {
    skipPictureToDescribe(id);
    const contextId = toKindScopedComposerContextId("image", id);
    if (
      composerMountedRef.current &&
      attachmentTargetKeyRef.current === composerTargetKey(target)
    ) {
      for (const editorRef of [composerEditorRef, noteTarget?.editorRef])
        editorRef?.current?.dropPictureLabel(contextId, name);
    }
    const withoutLabel = (text: string) =>
      removeInlineContextReference(
        replaceComposerContextReferences(text, (named) =>
          named.contextId === contextId && !isPictureName(named.label, name)
            ? named.label
            : named.source,
        ),
        contextId,
      ).prompt;
    useComposerDraftStore.getState().rewriteTexts(target, withoutLabel);
    const question = activePendingProgress?.activeQuestion;
    const request = pendingUserInputs[0];
    if (!questionAttachmentTarget || !question || !request) return;
    const key = questionDraftKey(environmentId, activeThreadId, request.requestId);
    usePendingUserInputAnswers.setState((answers) => {
      const answer = answers[key]?.[question.id];
      if (!answer || !JSON.stringify(answer).includes(contextId)) return answers;
      const changed = {
        ...answer,
        ...(answer.customAnswer ? { customAnswer: withoutLabel(answer.customAnswer) } : {}),
        ...(answer.optionNotes
          ? {
              optionNotes: Object.fromEntries(
                Object.entries(answer.optionNotes).map(([option, note]) => [
                  option,
                  { ...note, text: withoutLabel(note.text) },
                ]),
              ),
            }
          : {}),
      };
      return { ...answers, [key]: { ...answers[key], [question.id]: changed } };
    });
  };
  /** Where an attachment that comes back belongs: ahead of those that were behind it. */
  const placeBefore = (attachmentId: string) => ({
    began: 0,
    later: retainedContextPayloads.attachmentsBehind.get(attachmentId) ?? new Set<string>(),
  });
  // The attachment intake below needs this text's edits, so the way back to it is a ref. Reading its
  // function here would keep the React Compiler from this whole component.
  const prepareAgainRef =
    useRef<ReturnType<typeof useComposerAttachmentIntake>["prepareAgain"]>(null);
  const returnPicture = (target: ComposerThreadTarget, picture: DraftPicture) => {
    const addition = placeBefore(picture.id);
    if (!isReadyPicture(picture)) {
      prepareAgainRef.current?.(target, { ...picture, addition });
      return;
    }
    const shown = picture.previewUrl
      ? cloneComposerImageForRetry(picture)
      : { ...picture, previewUrl: URL.createObjectURL(picture.file) };
    addComposerDraftImages(target, [shown], { allowDuplicates: true, addition });
  };
  const swapPictures = ({
    imagesToRemove,
    imagesToRestore,
  }: Pick<
    ReturnType<typeof reconcileAttachmentContextReferences>,
    "imagesToRemove" | "imagesToRestore"
  >) => {
    for (const imageId of imagesToRemove) takePicture(attachmentDraftTarget, imageId);
    for (const picture of imagesToRestore) returnPicture(attachmentDraftTarget, picture);
  };
  const swapFiles = ({
    filesToRemove,
    filesToRestore,
  }: Pick<
    ReturnType<typeof reconcileAttachmentContextReferences>,
    "filesToRemove" | "filesToRestore"
  >) => {
    for (const fileId of filesToRemove) takeFile(attachmentDraftTarget, fileId);
    for (const file of filesToRestore) returnFile(attachmentDraftTarget, file);
  };
  const takeFile = (target: ComposerThreadTarget, fileId: string) => {
    const files = getComposerDraft(target)?.files ?? [];
    const behind = files.slice(files.findIndex(({ id }) => id === fileId) + 1);
    retainedContextPayloads.attachmentsBehind.set(fileId, new Set(behind.map(({ id }) => id)));
    removeComposerDraftFile(target, fileId);
  };
  const returnFile = (target: ComposerThreadTarget, file: ComposerFileAttachment) =>
    addComposerDraftFiles(target, [file], {
      allowDuplicates: true,
      addition: placeBefore(file.id),
    });
  const readUnnamedPicturesStable = useStableCallback(() =>
    cutTakes.unnamed
      ? unnamedPictureIds({
          images: [...standaloneComposerImages, ...allPreparingComposerImages],
          queued: queuedAttachmentBindings,
          namedContextIds: new Set([
            ...readSavedContextIds(promptRef.current),
            ...contextIdsInNotes,
            ...readCommentContextIds(),
          ]),
          arriving: retainedContextPayloads.arrivingPictures,
        })
      : [],
  );
  const onMovePicturesStable = useStableCallback((move: DraftPictureMove, note?: string) => {
    // Each note and the answer has its own undo, and a picture stays while another names it.
    const others = Object.values(readOptionNotes()).flatMap(({ text }) =>
      text === note ? [] : collectInlineContextIds(text),
    );
    if (note !== undefined) others.push(...readSavedContextIds(promptRef.current));
    const changes = movePictures({
      move: move.joins
        ? move
        : { ...move, pictureIds: move.pictureIds.filter((id) => !others.includes(id)) },
      imagesIn: picturesIn,
      filesIn: (target) => getComposerDraft(target)?.files ?? [],
      queued: queuedAttachmentBindings,
      removedQueued: activeRemovedEditingQueuedAttachments ?? [],
      taken: retainedContextPayloads.takenPictures,
      homes: retainedContextPayloads.pictureHomes,
      target: attachmentDraftTarget,
    });
    for (const { id, target } of changes.imagesToRemove) takePicture(target, id);
    for (const { image, target } of changes.imagesToRestore) returnPicture(target, image);
    for (const { id, target } of changes.filesToRemove) takeFile(target, id);
    for (const { file, target } of changes.filesToRestore) returnFile(target, file);
    for (const id of changes.queuedIdsToRemove) onRemoveEditingQueuedAttachment(id);
    for (const attachment of changes.queuedToRestore)
      onRestoreEditingQueuedAttachment?.(attachment);
  });
  const onPromptChange = (
    nextPrompt: string,
    nextCursor: number,
    expandedCursor: number,
    cursorAdjacentToMention: boolean,
    contextIds: string[],
    textChanged: boolean,
    history?: ComposerHistoryStep,
  ) => {
    const change: ComposerTextChange = {
      before: promptRef.current,
      after: nextPrompt,
      history,
      commentsBefore: draftContextIds(promptRef.current, composerReviewComments),
      named: cutTakes.named,
    };
    refreshWorkspaceSnapshotOnTyping();
    const updateTrigger = () => {
      if (textChanged) {
        editComposerTrigger(nextPrompt, expandedCursor, cursorAdjacentToMention);
      } else {
        followComposerCaret(nextPrompt, expandedCursor, cursorAdjacentToMention);
      }
    };
    if (activePendingProgress?.activeQuestion && pendingUserInputs.length > 0) {
      if (activePendingProgress.activeQuestion.allowCustomAnswer === false) return;
      setComposerCursor(nextCursor);
      updateTrigger();
      if (textChanged) noteTyping(composerDraftTargetKey);
      onChangeActivePendingUserInputCustomAnswer(
        activePendingProgress.activeQuestion.id,
        nextPrompt,
        nextCursor,
        expandedCursor,
        cursorAdjacentToMention,
      );
      if (!textChanged || isLiteralPendingAnswer) return;
      const changes = reconcileAttachmentContextReferences({
        referencedContextIds: new Set([
          ...contextIds,
          ...contextIdsInNotes,
          ...readCommentContextIds(),
        ]),
        files: composerFiles,
        keepsUnnamedFiles: true,
        change,
        images: [...composerImages, ...allPreparingComposerImages],
        previewAnnotations: [],
        retained: retainedContextPayloads,
      });
      swapPictures(changes);
      swapFiles(changes);
      return;
    }
    onTypingGuardDraftChange();
    if (textChanged) noteTyping(composerDraftTargetKey);
    if (textChanged) props.onPromptEdit();
    if (textChanged) pendingPromptHistoryRef.current = null;
    promptRef.current = nextPrompt;
    setPrompt(nextPrompt);
    if (promptHistoryPositionRef.current?.position.recalled !== nextPrompt) {
      promptHistoryPositionRef.current = null;
    }
    if (!isLiteralPendingAnswer) {
      promptCursorClamper.markEditorCursor(nextPrompt, nextCursor);
    }
    setComposerCursor(nextCursor);
    updateTrigger();
    keepNamedContext(
      [...contextIds, ...readSavedContextIds(nextPrompt), ...readCommentContextIds()],
      change,
    );
  };
  /** What the message carries follows what its text names. */
  const keepNamedContext = (contextIds: ReadonlyArray<string>, change?: ComposerTextChange) => {
    if (contextIds.length === 0 && composerContextRecords.size === 0) return;
    const referenced = new Set(contextIds);
    const retained = retainedContextPayloads;

    const liveTerminalIds = new Set<string>(
      composerTerminalContexts.map((context) => terminalContextReference(context).contextId),
    );
    const restoredTerminals = [...referenced].flatMap((contextId) => {
      if (liveTerminalIds.has(contextId)) return [];
      const context = retained.terminals.get(contextId);
      return context ? [context] : [];
    });
    const nextTerminals = [
      ...composerTerminalContexts.filter((context) =>
        referenced.has(terminalContextReference(context).contextId),
      ),
      ...restoredTerminals,
    ];
    for (const context of composerTerminalContexts) {
      const contextId = terminalContextReference(context).contextId;
      if (!referenced.has(contextId)) retained.terminals.set(contextId, context);
    }
    if (nextTerminals.length !== composerTerminalContexts.length || restoredTerminals.length > 0) {
      setComposerDraftTerminalContexts(composerDraftTarget, nextTerminals);
    }

    const liveThreadIds = new Set<string>(composerThreadContexts.map((record) => record.contextId));
    const restoredThreads = [...referenced].flatMap((contextId) => {
      if (liveThreadIds.has(contextId)) return [];
      const record = retained.threads.get(contextId);
      return record ? [record] : [];
    });
    const nextThreads = [
      ...composerThreadContexts.filter((record) => referenced.has(record.contextId)),
      ...restoredThreads,
    ];
    for (const record of composerThreadContexts) {
      if (!referenced.has(record.contextId)) retained.threads.set(record.contextId, record);
    }
    if (nextThreads.length !== composerThreadContexts.length || restoredThreads.length > 0) {
      setComposerDraftThreadContexts(composerDraftTarget, nextThreads);
    }

    const liveEnvironmentIds = new Set<string>(
      composerEnvironmentContexts.map((record) => record.contextId),
    );
    const restoredEnvironments = [...referenced].flatMap((contextId) => {
      if (liveEnvironmentIds.has(contextId)) return [];
      const record = retained.environments.get(contextId);
      return record ? [record] : [];
    });
    const nextEnvironments = [
      ...composerEnvironmentContexts.filter((record) => referenced.has(record.contextId)),
      ...restoredEnvironments,
    ];
    for (const record of composerEnvironmentContexts) {
      if (!referenced.has(record.contextId)) retained.environments.set(record.contextId, record);
    }
    if (
      nextEnvironments.length !== composerEnvironmentContexts.length ||
      restoredEnvironments.length > 0
    ) {
      setComposerDraftEnvironmentContexts(composerDraftTarget, nextEnvironments);
    }

    for (const comment of composerReviewComments) {
      const contextId = reviewCommentContextId(comment.id);
      if (!referenced.has(contextId)) {
        retained.reviewComments.set(contextId, comment);
        removeComposerDraftReviewComment(composerDraftTarget, comment.id);
      }
    }
    const liveReviewIds = new Set<string>(
      composerReviewComments.map((comment) => reviewCommentContextId(comment.id)),
    );
    for (const contextId of referenced) {
      if (liveReviewIds.has(contextId)) continue;
      const comment = retained.reviewComments.get(contextId);
      if (comment) {
        addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
      }
    }

    const attachmentChanges = reconcileAttachmentContextReferences({
      referencedContextIds: new Set([...referenced, ...contextIdsInNotes]),
      files: composerFiles,
      queuedAttachments: queuedAttachmentBindings,
      removedQueuedAttachments: activeRemovedEditingQueuedAttachments ?? [],
      change,
      images: [...composerImages, ...allPreparingComposerImages],
      previewAnnotations: composerPreviewAnnotations,
      retained: retainedContextPayloads,
    });
    swapPictures(attachmentChanges);
    for (const annotationId of attachmentChanges.annotationIdsToRemove) {
      removeComposerDraftPreviewAnnotation(composerDraftTarget, annotationId);
    }
    for (const restored of attachmentChanges.annotationsToRestore) {
      if (restored.image) addComposerDraftImages(attachmentDraftTarget, [restored.image]);
      addComposerDraftPreviewAnnotation(composerDraftTarget, restored.annotation, {
        appendReference: false,
      });
    }
    swapFiles(attachmentChanges);
    for (const attachmentId of attachmentChanges.queuedAttachmentIdsToRemove) {
      onRemoveEditingQueuedAttachment(attachmentId);
    }
    for (const attachment of attachmentChanges.queuedAttachmentsToRestore) {
      onRestoreEditingQueuedAttachment?.(attachment);
    }
  };
  const onPromptChangeStable = useStableCallback(onPromptChange);
  const onNoteTextChangeStable = useStableCallback(
    (...[before, after, contextIds, history]: Parameters<OptionNoteTools["onTextChange"]>) =>
      swapPictures(
        reconcileAttachmentContextReferences({
          referencedContextIds: new Set([
            ...contextIds,
            ...readSavedContextIds(promptRef.current),
            ...Object.values(optionNotes).flatMap(({ text }) =>
              text === before ? [] : collectInlineContextIds(text),
            ),
          ]),
          files: [],
          change: { before, after, history, named: cutTakes.named },
          images: [...composerImages, ...allPreparingComposerImages],
          previewAnnotations: [],
          retained: retainedContextPayloads,
        }),
      ),
  );

  const pendingPromptCursorRef = useRef<{
    targetKey: string;
    prompt: string;
    expandedCursor: number;
  } | null>(null);

  const applyPromptReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    options?: {
      expectedText?: string;
      expandedCursorAfterReplace?: number;
      selectionAfterReplace?: { start: number; end: number };
      focusEditorAfterReplace?: boolean;
      citationComment?: Pick<
        ComposerCitationCommentRequest,
        "citationStart" | "sourceAnchor" | "insertedSpaces" | "onKept"
      >;
    },
  ): boolean => {
    if (
      activePendingUserInput &&
      activePendingProgress?.activeQuestion?.allowCustomAnswer === false
    ) {
      return false;
    }
    const currentText = promptRef.current;
    const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
    const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
    if (
      options?.expectedText !== undefined &&
      currentText.slice(safeStart, safeEnd) !== options.expectedText
    ) {
      return false;
    }
    const next = replaceTextRange(promptRef.current, rangeStart, rangeEnd, replacement);
    const selection = options?.selectionAfterReplace;
    const nextCursor = collapseExpandedComposerCursor(
      next.text,
      selection?.start ?? options?.expandedCursorAfterReplace ?? next.cursor,
      isLiteralPendingAnswer,
    );
    const nextExpandedCursor =
      selection?.start ??
      expandCollapsedComposerCursor(next.text, nextCursor, isLiteralPendingAnswer);
    if (selection) composerEditorRef.current?.requestSelectionRange(next.text, selection);
    if (options?.citationComment) {
      composerEditorRef.current?.requestCitationComment({
        previousValue: currentText,
        value: next.text,
        ...options.citationComment,
      });
    }
    promptRef.current = next.text;
    pendingPromptCursorRef.current = {
      targetKey: attachmentTargetKeyRef.current,
      prompt: next.text,
      expandedCursor: nextExpandedCursor,
    };
    const activePendingQuestion = activePendingProgress?.activeQuestion;
    if (activePendingQuestion && activePendingUserInput) {
      onChangeActivePendingUserInputCustomAnswer(
        activePendingQuestion.id,
        next.text,
        nextCursor,
        nextExpandedCursor,
        isLiteralPendingAnswer,
      );
    } else {
      setPrompt(next.text);
      onTypingGuardDraftChange();
    }
    setComposerCursor(nextCursor);
    setComposerTrigger(
      isLiteralPendingAnswer ? null : detectComposerTrigger(next.text, nextExpandedCursor),
    );
    if (options?.focusEditorAfterReplace !== false) {
      window.requestAnimationFrame(() => {
        if (promptRef.current !== next.text) return;
        composerEditorRef.current?.focusAt(nextCursor);
      });
    }
    return true;
  };
  const applyPromptReplacementStable = useStableCallback(applyPromptReplacement);
  const applyMentionEdit = useStableCallback((edit: MentionEdit) => {
    // One in another window can be a moment behind; it takes the edit from the draft.
    if (activePendingProgress !== null || promptRef.current !== edit.text) return;
    const selection = composerEditorRef.current?.readSelectionRange();
    applyPromptReplacement(edit.start, edit.end, edit.replacement, {
      focusEditorAfterReplace: false,
      ...(selection && {
        selectionAfterReplace: {
          start: followCaret(selection.start, edit),
          end: followCaret(selection.end, edit),
        },
      }),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this composer for a mention that a finished clone fills in
  useLayoutEffect(
    () =>
      registerMentionComposer(composerDraftTargetKey, {
        settled: () =>
          composerEditorRef.current?.waitForComposition(AbortSignal.timeout(10_000)) ?? undefined,
        apply: applyMentionEdit,
      }),
    [applyMentionEdit, composerDraftTargetKey],
  );

  const readComposerSnapshot = (): {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  } => {
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      return editorSnapshot;
    }
    return {
      value: promptRef.current,
      cursor: composerCursor,
      expandedCursor: expandCollapsedComposerCursor(
        promptRef.current,
        composerCursor,
        isLiteralPendingAnswer,
      ),
      contextIds: isLiteralPendingAnswer ? [] : collectInlineContextIds(promptRef.current),
    };
  };
  const readComposerSnapshotStable = useStableCallback(readComposerSnapshot);

  const dictationDisabled =
    !canOperateThread ||
    environmentUnavailable !== null ||
    projectSelectionRequired ||
    isComposerApprovalState ||
    activePendingIsResponding ||
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const openDraftRoute = () =>
    void (routeKind === "draft" && typeof composerDraftTarget === "string"
      ? navigate({
          to: "/draft/$draftId",
          params: buildDraftThreadRouteParams(composerDraftTarget),
        })
      : navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(routeThreadRef),
        }));
  const activeQuestionForSpeech = activePendingProgress?.activeQuestion ?? null;
  const questionVoicePersistentDraft =
    questionAttachmentTarget &&
    activeThreadId &&
    questionRequest &&
    activePendingProgress &&
    activeQuestionForSpeech
      ? createPendingUserInputVoicePersistentDraft({
          environmentId,
          threadId: activeThreadId,
          requestId: questionRequest.requestId,
          question: activeQuestionForSpeech,
          questionIndex: activePendingProgress.questionIndex,
          onOpen: () =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(routeThreadRef),
            }),
        })
      : undefined;
  const acceptsAudio =
    !activePendingProgress &&
    fileStagingLimit !== null &&
    multipleModelSelections === null &&
    selectedProviderStatus !== null &&
    selectedProviderStatus.models.some(
      (model) => model.slug === selectedModel && model.supportsAudioInput === true,
    );
  const speechInput = useEnvironmentSpeechInput({
    acceptsAudio,
    attachAudio: async (wav, addition) => {
      const file = recordingFile(wav);
      const { staged } = await stageComposerAttachments([file], { addition });
      if (!staged) throw new Error(gt`Could not finish voice recording.`);
      saveVoiceRecording(file);
    },
    environmentId,
    projectId: activeProjectId,
    projectName,
    ownerKey: questionAttachmentTarget ?? composerDraftTargetKey,
    disabled: dictationDisabled,
    label: activeThread?.title ?? null,
    presented: !hiddenThread,
    allowDraftEdits: true,
    readsActivity: false,
    offerSetup: false,
    inlineSetup: true,
    persistentDraft: questionAttachmentTarget
      ? questionVoicePersistentDraft
      : {
          readStoredText: () => readComposerDraftPrompt(composerDraftTarget),
          commitStoredText: (text) => {
            const live = resolveLiveComposerDraftTarget(composerDraftTarget);
            if (live !== null) setComposerDraftPrompt(live, text);
          },
          // The route, not the draft target: a queued-message edit has a draft id but no route.
          open: openDraftRoute,
        },
    waitForSubmission: (signal) => pendingDraftWork.wait(attachmentTargetKey, signal),
    waitForDraft: (signal) => composerEditorRef.current?.waitForComposition(signal),
    readDraft: () => {
      const snapshot = readComposerSnapshot();
      return {
        text: snapshot.value,
        selection: composerEditorRef.current?.readSelectionRange() ?? {
          start: snapshot.expandedCursor,
          end: snapshot.expandedCursor,
        },
      };
    },
    commitDraft: (text, selection) => {
      const snapshot = readComposerSnapshot();
      applyPromptReplacement(0, snapshot.value.length, text, {
        expectedText: snapshot.value,
        selectionAfterReplace: selection,
        focusEditorAfterReplace: false,
      });
    },
  });
  const { blocksSubmission: voiceInputActive, submitAfterDictation } = speechInput;
  // Another question in the same card may still be recording or transcribing while on the last question.
  const otherQuestionVoiceActive =
    speechInput.busyElsewhere &&
    activeThreadId !== null &&
    activePendingUserInput !== null &&
    hasActiveVoiceInputForQuestionRequest(
      environmentId,
      activeThreadId,
      activePendingUserInput.requestId,
      activePendingUserInput.questions,
    );
  const pendingPrimaryAction = activePendingProgress
    ? {
        questionIndex: activePendingProgress.questionIndex,
        isLastQuestion: activePendingProgress.isLastQuestion,
        canAdvance:
          activePendingProgress.canAdvance &&
          !attachmentBlockReason &&
          !(questionPreparations[attachmentTargetKey] ?? 0) &&
          !(activePendingProgress.isLastQuestion && otherQuestionVoiceActive),
        isResponding: activePendingIsResponding,
        isComplete: Boolean(activePendingResolvedAnswers),
        canWait: activePendingUserInput?.responseMode === "message",
        onlyAfterTurn: !turnTakesText,
      }
    : null;
  const citationVoiceDraft = createComposerCitationVoiceDraft({
    label: activeThread?.title ?? null,
    composerDraftTarget,
    composerDraftTargetKey,
    questionAttachmentTarget,
    questionVoicePersistentDraft,
    openDraftRoute,
  });
  const citationComments = citationCommentsIn(composerDraftTarget);
  const committedQuestionVoiceDraftRef = useRef<{
    readonly draftKey: string;
    readonly draft: VoiceInputPersistentDraft;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the active question draft for citation saves that run during thread switches
  useLayoutEffect(() => {
    committedQuestionVoiceDraftRef.current =
      questionAttachmentTarget && questionVoicePersistentDraft
        ? { draftKey: `${composerDraftTargetKey}\u0000answer`, draft: questionVoicePersistentDraft }
        : null;
  });
  const submissionTarget = activePendingProgress ? "pending-user-input" : "provider-turn";
  const submissionBlocked = isComposerSubmissionBlocked({
    submissionTarget,
    noProviderAvailable,
    sendDisabledReason,
    attachmentBlockReason,
    environmentUnavailable: environmentUnavailable !== null,
  });
  const submitAfterPreparingImages = useSubmitAfterPreparingImages(
    attachmentTargetKey,
    submissionBlocked,
    JSON.stringify([
      activePendingProgress?.customAnswer ?? "",
      activePendingProgress?.selectedOptionValues ?? [],
    ]),
    [...composerImages, ...composerFiles].map((attachment) => attachment.id),
  );
  // The pending Submit button follows the answer's own blockers, matching submitComposer.
  const primaryActionSendDisabledReason =
    (activePendingProgress ? attachmentBlockReason : sendDisabledReason) ??
    (speechInput.preparing ? gt`Preparing voice input` : null);
  const primaryActionEnvironmentUnavailable =
    environmentUnavailable !== null ||
    (!activePendingProgress && (noProviderAvailable || projectSelectionRequired));
  const composerSuggestionsVisible =
    composerMenuOpen && !hiddenThread && !speechInput.freezesEditor;
  const composerSuggestionListVisible = composerSuggestionsVisible && composerMenuItems.length > 0;
  const dictationShortcutLabel = useDictationShortcut({
    keybindings,
    speech: speechInput,
    menuOpen: composerSuggestionsVisible,
    disabled: dictationDisabled,
    terminalOpen,
    modelPickerOpen: isComposerModelPickerOpen,
    ...(backgroundThread ? { targetRef: composerFormRef } : {}),
  });
  const dictationLevelFloats =
    speechInput.state.phase === "recording" || speechInput.state.phase === "transcribing";
  // The stack holds this form and the cards a parent renders above it, so the meter clears them all.
  const [dictationPillHost, setDictationPillHost] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finds the composer stack a parent renders, in the DOM
  useLayoutEffect(() => {
    setDictationPillHost(
      dictationLevelFloats
        ? (composerFormRef.current?.closest<HTMLElement>('[data-chat-composer-stack="true"]') ??
            null)
        : null,
    );
  }, [dictationLevelFloats]);
  const dictationPill = dictationLevelFloats ? (
    <div
      data-chat-composer-dictation-pill="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-full z-20 flex justify-center",
        // Both sit centered above the composer, so the pill moves above the button.
        props.scrollToEndShown && !composerSuggestionsVisible ? "mb-12" : "mb-2",
      )}
    >
      <ComposerDictationLevelPill
        ownerKey={questionAttachmentTarget ?? composerDraftTargetKey}
        live={speechInput.state.phase === "recording"}
      />
    </div>
  ) : null;
  const speechDownload = speechInput.state.phase === "idle" ? (speechInput.download ?? null) : null;
  const downloadSpeechModel = useStableCallback(() => void speechInput.setup.download());
  const cancelSpeechModelDownload = useStableCallback(
    () => void speechInput.setup.cancelDownload(),
  );
  const startSetupRecording = useStableCallback(() => void speechInput.setup.startRecording());
  // Another draft's recording dims this mic in place, so the footer keeps its width.
  const showMic = speechInput.available || speechDownload || speechInput.busyElsewhere;
  const speechControls =
    showMic || speechInput.state.phase === "error" ? (
      <>
        <ComposerSpeechNotice
          state={speechInput.state}
          download={speechDownload}
          disabled={
            dictationDisabled ||
            (!speechInput.available && speechInput.state.errorAction !== "settings")
          }
          onStart={() => void speechInput.start()}
          onCancel={() => speechInput.cancel()}
          onCancelDownload={() => void speechInput.setup.cancelDownload()}
          onSkipPostProcessing={() => speechInput.skipPostProcessing()}
        />
        {showMic ? (
          <ComposerSpeechControls
            floatingStatus
            download={speechDownload}
            state={speechInput.state}
            shortcutLabel={dictationShortcutLabel}
            rawAudio={speechInput.rawAudio}
            disabled={dictationDisabled || speechInput.busyElsewhere}
            onStart={() => void speechInput.start()}
            onPrewarm={speechInput.prewarm}
            onStop={() => void speechInput.stop()}
            onCancel={() => speechInput.cancel()}
            onSkipPostProcessing={() => speechInput.skipPostProcessing()}
          />
        ) : null}
      </>
    ) : null;

  const resolveActiveComposerTrigger = (): {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  } => {
    const snapshot = readComposerSnapshot();
    return {
      snapshot,
      trigger: isLiteralPendingAnswer
        ? null
        : resolveComposerTrigger(snapshot.value, snapshot.expandedCursor),
    };
  };

  const { onUsageLimitsCommand } = props;
  const insertSkillText = useStableCallback(
    (input: {
      sessionKey: string;
      targetKey: string;
      prompt: string;
      trigger: ComposerTrigger;
      instructions: string | null;
    }) => {
      if (
        !composerEditorRef.current ||
        input.sessionKey !== `${environmentId}:${gitCwd}:${composerSessionKey}` ||
        input.targetKey !== attachmentTargetKey ||
        promptRef.current !== input.prompt
      )
        return;
      const selection = composerEditorRef.current.readSelectionRange();
      if (selection.start !== input.trigger.rangeEnd || selection.end !== input.trigger.rangeEnd)
        return;
      if (input.instructions === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't insert skill instructions. Choose a complete, readable local skill file.`,
        });
        return;
      }
      const lengthError = answeringPendingQuestion
        ? null
        : getComposerPromptLengthValidationMessage(
            `${input.prompt.slice(0, input.trigger.rangeStart)}${input.instructions}\n${input.prompt.slice(input.trigger.rangeEnd)}`,
            m,
          );
      if (lengthError !== null) {
        toastManager.add({ type: "error", title: lengthError });
        return;
      }
      if (
        applyPromptReplacement(
          input.trigger.rangeStart,
          input.trigger.rangeEnd,
          `${input.instructions}\n`,
          {
            expectedText: input.prompt.slice(input.trigger.rangeStart, input.trigger.rangeEnd),
          },
        )
      )
        setComposerHighlightedItemId(null);
    },
  );
  const onMentionQueryStable = useStableCallback((query: string) => {
    const { snapshot, trigger } = resolveActiveComposerTrigger();
    if (trigger?.kind !== "path") return;
    const replacement = `@${query}`;
    const rangeEnd = extendReplacementRangeForTrailingSpace(
      snapshot.value,
      trigger.rangeEnd,
      replacement,
    );
    applyPromptReplacement(trigger.rangeStart, rangeEnd, replacement, {
      expectedText: snapshot.value.slice(trigger.rangeStart, rangeEnd),
    });
    setComposerHighlightedItemId(null);
  });
  const onSelectComposerItem = (item: ComposerCommandItem) => {
    if (speechInput.freezesEditor || composerSelectLockRef.current) return;
    composerSelectLockRef.current = true;
    window.requestAnimationFrame(() => {
      composerSelectLockRef.current = false;
    });
    if (item.type === "search-all") {
      item.run();
      return;
    }
    if (item.type === "filter") {
      onMentionQueryStable(item.query);
      return;
    }
    const { snapshot, trigger } = resolveActiveComposerTrigger();
    if (!trigger) return;
    if (item.type === "path") {
      const { environmentId: searchedId, cwd: searchedCwd } = item.onMachine ?? {
        environmentId,
        cwd: gitCwd,
      };
      if (!isPathSuggestionCurrent(item.searchTarget, trigger, searchedId, searchedCwd)) return;
      if (item.elsewhere) {
        item.elsewhere.add({
          target: composerDraftTarget,
          prompt: snapshot.value,
          range: { start: trigger.rangeStart, end: trigger.rangeEnd },
        });
        return;
      }
      const machineFile = item.onMachine
        ? machineFileContextRecord(item.onMachine.environmentId, {
            cwd: item.onMachine.cwd,
            path: item.path,
            kind: item.pathKind,
            machine: item.onMachine.label,
          })
        : null;
      // An answer to an agent's question carries no machines, so it names the place in words.
      const inWords = machineFile?.file && activePendingProgress !== null;
      const replacement = inWords
        ? `${joinedPath(machineFile.file.cwd, machineFile.file.path)} (${machineFile.file.machine}) `
        : machineFile
          ? `${formatInlineContextReference(environmentContextReference(machineFile))} `
          : `${serializeComposerFileLink(item.path)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        if (machineFile && !inWords) {
          addComposerDraftEnvironmentContexts(composerDraftTarget, [machineFile], {
            appendReference: false,
          });
        }
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "picture") {
      const replacement = `${formatInlineContextReference(item.reference)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) setComposerHighlightedItemId(null);
      return;
    }
    if (item.type === "slash-command") {
      if (item.command === "model") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          setIsComposerModelPickerOpen(true);
        }
        return;
      }
      if (item.command === "wrapped") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          void navigate({ to: "/wrapped" });
        }
        return;
      }
      if (item.command === "secret") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          startAddingSecret(trigger.rangeStart);
        }
        return;
      }
      if (item.command === "clear" || item.command === "fork") {
        const clearCommand = () => {
          if (
            !composerMountedRef.current ||
            composerDraftTargetKeyRef.current !== composerDraftTargetKey ||
            promptRef.current !== snapshot.value
          )
            return false;
          // Sending /fork refuses a draft with attachments or context; the menu matches it.
          if (item.command === "fork") {
            const draft = getComposerDraft(composerDraftTarget);
            if (
              (draft && composerDraftHasUserContent({ ...draft, prompt: "" })) ||
              countPreparingComposerImages(composerDraftTargetKey) > 0
            )
              return false;
          }
          const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "");
          if (applied) setComposerHighlightedItemId(null);
          return applied;
        };
        if (item.command === "fork") void props.onForkLatest?.(clearCommand);
        else if (clearCommand()) props.onFreshSession?.();
        return;
      }
      if (item.command === "side" || item.command === "btw") {
        if (props.sideChatDisabledReason) return;
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          trigger.rangeEnd,
          `/${item.command} `,
          { expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd) },
        );
        if (applied) setComposerHighlightedItemId(null);
        return;
      }
      return;
    }
    if (item.type === "provider-slash-command") {
      if (
        item.command.name === USAGE_LIMITS_COMMAND.name &&
        onUsageLimitsCommand &&
        !composerDraftHasNonPromptContent(getComposerDraft(composerDraftTarget))
      ) {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
          focusEditorAfterReplace: false,
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          onUsageLimitsCommand();
        }
        return;
      }
      const replacement = `/${item.command.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "skill") {
      if (snapshot.value[trigger.rangeStart] === ":") {
        if (!environmentId || !gitCwd) return;
        const workKey = attachmentTargetKey;
        if (pendingDraftWork.has(workKey)) return;
        void pendingDraftWork.readSkillText(workKey, async () => {
          const result = await executeAtomQuery(
            appAtomRegistry,
            projectEnvironment.readFile({
              environmentId,
              input: { cwd: gitCwd, relativePath: item.skill.path },
            }),
            { refresh: true, signal: AbortSignal.timeout(15_000) },
          );
          insertSkillText({
            sessionKey: `${environmentId}:${gitCwd}:${composerSessionKey}`,
            targetKey: workKey,
            prompt: snapshot.value,
            trigger,
            instructions:
              result._tag === "Success" ? providerSkillInstructions(result.value) : null,
          });
        });
        return;
      }
      const replacement = `$${item.skill.name} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "pull-request") {
      if (
        trigger.kind !== "pull-request" ||
        !composerMenuItemsRef.current.some((candidate) => candidate.id === item.id)
      ) {
        return;
      }
      const comment = buildPullRequestReferenceContext(item.pullRequest);
      const replacement = `${formatInlineContextReference(
        reviewCommentContextReference(comment),
      )} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftReviewComment(composerDraftTarget, comment, {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "thread") {
      if (trigger.kind !== "path") return;
      const shell = readThreadShell(item.thread);
      if (!shell) return;
      const record = threadContextRecord(item.thread, shell.title);
      const replacement = `${formatInlineContextReference(threadContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftThreadContexts(attachmentDraftTarget, [record], {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "model") {
      if (trigger.kind !== "path") return;
      const replacement = `${formatComposerModelMention(item.instanceId, item.model)} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        setComposerHighlightedItemId(null);
      }
      return;
    }
    if (item.type === "environment") {
      if (trigger.kind !== "path") return;
      const record = environmentContextRecord(item.environmentId, item.label);
      const replacement = `${formatInlineContextReference(environmentContextReference(record))} `;
      const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        trigger.rangeEnd,
        replacement,
      );
      const applied = applyPromptReplacement(trigger.rangeStart, replacementRangeEnd, replacement, {
        expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd),
      });
      if (applied) {
        addComposerDraftEnvironmentContexts(composerDraftTarget, [record], {
          appendReference: false,
        });
        setComposerHighlightedItemId(null);
      }
      return;
    }
  };
  const onSelectComposerItemStable = useStableCallback(onSelectComposerItem);

  const onComposerMenuItemHighlighted = (itemId: string | null) => {
    setComposerHighlightedItemId(itemId);
    setComposerHighlightedSearchKey(composerMenuSearchKey);
  };
  const onComposerMenuItemHighlightedStable = useStableCallback(onComposerMenuItemHighlighted);
  const onRefocusEditorStable = useStableCallback(() => composerEditorRef.current?.focus());
  const onDismissComposerMenuStable = useStableCallback(() => {
    dismissComposerTrigger(composerTrigger);
  });

  const nudgeComposerMenuHighlight = (key: "ArrowDown" | "ArrowUp") => {
    if (composerMenuItems.length === 0) return;
    const highlightedIndex = composerMenuItems.findIndex(
      (item) => item.id === activeComposerMenuItemId,
    );
    const normalizedIndex = highlightedIndex >= 0 ? highlightedIndex : key === "ArrowDown" ? -1 : 0;
    const offset = key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      (normalizedIndex + offset + composerMenuItems.length) % composerMenuItems.length;
    const nextItem = composerMenuItems[nextIndex];
    setComposerHighlightedItemId(nextItem?.id ?? null);
    setComposerHighlightedSearchKey(composerMenuSearchKey);
  };

  const stepMentionTab = (step: 1 | -1) => {
    if (!mentionFilterRow) return false;
    onMentionQueryStable(mentionTabBeside(mentionFilterRow, step));
    return true;
  };

  const blurMobileComposerAfterSend = () => {
    if (!isSoftwareKeyboardOpen) return;
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    const { activeElement } = view.document;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    setIsComposerFocused(false);
  };

  const shouldBlurMobileComposerOnSubmit = () => {
    if (!isSoftwareKeyboardOpen) return false;
    if (isSendBusy || submissionBlocked || environmentUnavailable !== null || phase === "running") {
      return false;
    }
    if (activePendingProgress) {
      return activePendingProgress.isLastQuestion && Boolean(activePendingResolvedAnswers);
    }
    return hasMessageToSend;
  };

  const submitComposerRef = useRef<
    (
      dispatchMode?: ComposerDispatchMode,
      submissionIntent?: ComposerSubmissionIntent,
      options?: { readonly afterDictation?: boolean },
    ) => void
  >(() => {});
  const turnActive = phase === "running" || phase === "connecting";
  const draftHasContent = composerDraftHasUserContent(composerDraft);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server ends the turn, so the draft written during it is marked while both are there
  useLayoutEffect(() => {
    if (turnActive && draftHasContent) markFollowUpDraft(composerDraftTarget);
  }, [turnActive, draftHasContent, composerDraftTarget]);
  // Send-and-next shares its default chord with steer/queue and Send now. While the thread still
  // looks like it means those, the chord must not leave it.
  const readSendAndNextChord = (event: KeyboardEvent) => {
    const { sendsQueuedMessage, followsUp } = sendAndNextChordMeanings({
      event,
      keybindings,
      context: () => getShortcutContext(event.target),
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isDraftThread: routeKind === "draft",
      sendShortcut: settings.sendShortcut,
      prompt: promptRef.current,
    });
    return {
      sendsQueuedMessage,
      staysInThread: followsUp && (isFollowUpDraft(composerDraftTarget) || threadOwesWork()),
    };
  };
  const submitComposer = (
    event?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    options?: {
      readonly afterDictation?: boolean;
      readonly fromShortcut?: boolean;
      readonly ctrlEnter?: boolean;
      readonly sendsQueuedMessage?: boolean;
      readonly staysInThread?: boolean;
    },
  ) => {
    const sendIntent = options?.staysInThread ? "foreground" : submissionIntent;
    if (voiceInputActive && !options?.afterDictation) {
      event?.preventDefault();
      const queuedOwnerKey = attachmentTargetKey;
      const cancelGeneration = composerAttachmentCancelGeneration(queuedOwnerKey);
      const capturedDraftTarget = composerDraftTarget;
      const resolvedDispatchMode =
        dispatchMode ??
        resolveComposerDispatchMode({
          running: phase === "running" || phase === "connecting",
          alternateModifier: false,
          activeTurnDefault: followUpBehavior,
          canSteer,
        });
      const capturedDetachedSend =
        questionAttachmentTarget === null ? (captureDetachedSend?.() ?? null) : null;
      const capturedSendContext =
        capturedDetachedSend !== null ? (composerRef.current?.getSendContext() ?? null) : null;
      const capturedSubmissionTarget = submissionTarget;
      submitAfterDictation((transcribedText) => {
        if (composerAttachmentCancelGeneration(queuedOwnerKey) !== cancelGeneration) return;
        const stillLive =
          composerMountedRef.current && attachmentTargetKeyRef.current === queuedOwnerKey;
        if (stillLive) {
          submitComposerRef.current(dispatchMode, sendIntent, { afterDictation: true });
          return;
        }
        if (!capturedDetachedSend || !capturedSendContext) return;
        if (hasPendingKeys(queuedOwnerKey)) {
          toastManager.add({
            type: "info",
            title: gt`Dictation wasn’t sent. Secure or remove the keys in the original draft, then send again.`,
          });
          return;
        }
        if (
          pendingDraftWork.has(queuedOwnerKey) ||
          countPreparingComposerImages(queuedOwnerKey) > 0
        ) {
          return;
        }
        const liveTarget = resolveLiveComposerDraftTarget(capturedDraftTarget);
        const latestDraft =
          liveTarget !== null
            ? useComposerDraftStore.getState().getComposerDraft(liveTarget)
            : null;
        submitComposerDraft({
          resolve: m,
          prompt: transcribedText,
          submissionTarget: capturedSubmissionTarget,
          event: undefined,
          onSend: (sendEvent) => {
            capturedDetachedSend(sendEvent, resolvedDispatchMode, sendIntent, undefined, {
              prompt: transcribedText,
              sendContext: {
                ...capturedSendContext,
                ...(latestDraft
                  ? {
                      images: latestDraft.images,
                      files: latestDraft.files,
                      terminalContexts: latestDraft.terminalContexts,
                      previewAnnotations: latestDraft.previewAnnotations,
                      reviewComments: latestDraft.reviewComments,
                      threadContexts: latestDraft.threadContexts,
                      environmentContexts: latestDraft.environmentContexts,
                    }
                  : {}),
                prompt: transcribedText,
              },
            });
            return true;
          },
        });
      });
      return false;
    }
    if (
      (activePendingProgress?.isLastQuestion && otherQuestionVoiceActive) ||
      submissionBlocked ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    ) {
      event?.preventDefault();
      return false;
    }
    if (composerSendHeld) {
      event?.preventDefault();
      return false;
    }
    // Sending now would leave a still-compressing image out of the answer, so wait for it.
    if (
      activeThreadId &&
      questionAttachmentTarget &&
      submitAfterPreparingImages(() => submitComposerRef.current(dispatchMode, sendIntent))
    ) {
      event?.preventDefault();
      return false;
    }
    if (notifyIfDraftWorkPending(attachmentTargetKey, m)) {
      event?.preventDefault();
      return false;
    }
    if (
      options?.sendsQueuedMessage &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      onSteerNextQueuedMessage()
    ) {
      return true;
    }
    if (
      options?.fromShortcut &&
      // Send-and-next shares Mod+Shift+Enter with the queue shortcut when sending needs a modifier,
      // and migrated non-Mac configs keep composer Mod+Enter after prepended Ctrl+Enter.
      ((submissionIntent === "next" &&
        (composerRequiresModifier(settings.sendShortcut, promptRef.current) ||
          (options.ctrlEnter === true && !isMacPlatform(navigator.platform)))) ||
        (submissionIntent === "alternate" &&
          (dispatchMode === "steer" ||
            (options.ctrlEnter === true && !isMacPlatform(navigator.platform))))) &&
      !activePendingProgress &&
      !isEditingQueuedMessage &&
      promptRef.current.trim().length === 0 &&
      !composerDraftHasUserContent(getComposerDraft(composerDraftTarget)) &&
      countPreparingComposerImages(attachmentTargetKey) === 0 &&
      onSteerNextQueuedMessage()
    ) {
      return true;
    }
    // An empty draft has nothing to send; Enter does what the Resume thread button does.
    if (showResumeAction && !activePendingProgress && promptRef.current.trim().length === 0) {
      event?.preventDefault();
      if (isSendBusy || environmentUnavailable !== null) return false;
      onResume();
      return true;
    }
    const submission = submitComposerDraft({
      resolve: m,
      prompt: promptRef.current,
      submissionTarget,
      event,
      onSend: (sendEvent) => {
        providerInputRejectedRef.current = false;
        onSend(
          sendEvent,
          dispatchMode ??
            resolveComposerDispatchMode({
              running: phase === "running" || phase === "connecting",
              alternateModifier: false,
              activeTurnDefault: followUpBehavior,
              canSteer,
            }),
          sendIntent,
        );
        return !providerInputRejectedRef.current;
      },
    });
    setComposerSubmissionError(submission.validationMessage);
    if (!submission.didDispatch) return false;
    onTypingGuardSend();
    forgetTyping(composerDraftTargetKey);
    if (shouldBlurMobileComposerOnSubmit()) {
      blurMobileComposerAfterSend();
    }
    return true;
  };
  const submitComposerStable = useStableCallback(submitComposer);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed submission handler to the asynchronous dictation completion
  useLayoutEffect(() => {
    submitComposerRef.current = (mode, intent, options) =>
      submitComposerStable(undefined, mode, intent, options);
  }, [submitComposerStable]);
  useDictationSubmissionShortcut({
    enabled: voiceInputActive && !speechInput.preparing,
    onKeyDown: (event) => {
      const intent = composerSubmissionIntentForKey({
        event,
        keybindings,
        context: getShortcutContext(event.target),
        isSoftwareKeyboardOpen,
        hasSoftwareKeyboard,
        isDraftThread: routeKind === "draft",
        isRunning: phase === "running" || phase === "connecting",
        sendShortcut: settings.sendShortcut,
        prompt: promptRef.current,
      });
      if (!intent) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      submitComposer(
        undefined,
        resolveComposerDispatchMode({
          running: phase === "running" || phase === "connecting",
          alternateModifier: intent === "alternate",
          canSteer,
          activeTurnDefault: followUpBehavior,
        }),
        intent === "next" && readSendAndNextChord(event).staysInThread ? "foreground" : intent,
      );
    },
  });
  const handleSubmitMessage = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const running = phase === "running" || phase === "connecting";
    const alternateModifier = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
    submitComposer(
      event,
      resolveComposerDispatchMode({
        running,
        alternateModifier,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
      running && alternateModifier ? "alternate" : undefined,
    );
  };
  const handleSubmitMessageStable = useStableCallback(handleSubmitMessage);
  const submitWithoutEvent = (intent?: ComposerSubmissionIntent) => {
    return submitComposer(
      undefined,
      resolveComposerDispatchMode({
        running: phase === "running" || phase === "connecting",
        alternateModifier: false,
        activeTurnDefault: followUpBehavior,
        canSteer,
      }),
      intent,
    );
  };
  const submitCitationAndSendStable = useStableCallback(() => submitWithoutEvent());
  const sendAndCloseTab = useStableCallback(() => submitWithoutEvent("close"));
  // A question or another thread took the editor while a citation comment was
  // unsaved. Keep the comment in the prompt that comes back afterward.
  const saveCitationDraftToPrompt = (
    replacedValue: string,
    savedValue: string,
    draftKey: string,
  ) => {
    const previousQuestion = committedQuestionVoiceDraftRef.current;
    if (previousQuestion && previousQuestion.draftKey === draftKey) {
      if (previousQuestion.draft.readStoredText() !== replacedValue) return;
      previousQuestion.draft.commitStoredText(savedValue);
      return;
    }
    if (draftKey !== composerDraftTargetKey) {
      // The editor's layout effect runs before this component's, so the ref still holds the thread being left.
      const previousTarget = committedComposerDraftTargetRef.current;
      if (composerTargetKey(previousTarget) !== draftKey) return;
      const live = resolveLiveComposerDraftTarget(previousTarget);
      if (live === null || readComposerDraftPrompt(live) !== replacedValue) return;
      setComposerDraftPrompt(live, savedValue);
      return;
    }
    if (replacedValue !== prompt) return;
    if (promptRef.current === replacedValue) promptRef.current = savedValue;
    setPrompt(savedValue);
  };
  const saveCitationDraftToPromptStable = useStableCallback(saveCitationDraftToPrompt);
  const compactThreadContext = () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      compactDisabled ||
      noProviderAvailable ||
      activePendingApproval !== null ||
      pendingUserInputs.length > 0 ||
      phase === "running" ||
      isSendBusy ||
      !activeThreadId
    ) {
      return;
    }
    onCompactContext();
  };
  const compactThreadContextStable = useStableCallback(compactThreadContext);
  const expandMobileComposer = () => {
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    if (mobileComposerExpandFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
    }
    if (mobileComposerExpandReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
    }
    mobileComposerExpandInFlightRef.current = true;
    setIsComposerFocused(true);
    mobileComposerExpandFrameRef.current = window.requestAnimationFrame(() => {
      mobileComposerExpandFrameRef.current = null;
      composerEditorRef.current?.focusAtEnd();
      mobileComposerExpandReleaseFrameRef.current = window.requestAnimationFrame(() => {
        mobileComposerExpandReleaseFrameRef.current = null;
        mobileComposerExpandInFlightRef.current = false;
      });
    });
  };
  const expandMobileComposerStable = useStableCallback(expandMobileComposer);

  // Escape dismisses the suggestion so Tab moves focus again.
  const { suggestion: promptSuggestion, dismiss: dismissPromptSuggestion } = usePromptSuggestion(
    environmentId,
    activeThread,
    activeThreadRuns,
  );
  // After /clear the next message starts a fresh session that cannot see what the suggestion refers to.
  const freshSessionArmed = useFreshSessionArmed(scopedThreadKey(routeThreadRef));
  // Offered only where the default placeholder would show, so it never hides a pending question.
  const offeredPromptSuggestion =
    phase !== "running" &&
    !isSendBusy &&
    !freshSessionArmed &&
    !voiceInputActive &&
    composerContextRecords.size === 0 &&
    !isComposerApprovalState &&
    !activePendingProgress &&
    !projectSelectionRequired &&
    !showProviderUnavailable
      ? promptSuggestion
      : null;

  const canRecallPromptHistory = useStableCallback(
    (targetKey: string, edge: "start" | "end") =>
      composerDraftTargetKey === targetKey &&
      pendingUserInputs.length === 0 &&
      composerImagesRef.current.length === 0 &&
      composerFilesRef.current.length === 0 &&
      composerTerminalContextsRef.current.length === 0 &&
      composerPreviewAnnotations.length === 0 &&
      composerReviewComments.length === 0 &&
      composerEditorRef.current?.isCaretOnVisualEdge(edge) === true,
  );

  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem?: boolean) => {
    if (key === "Escape" && composerSendHeld && !event.isComposing) {
      cancelHeldSend();
      return true;
    }
    const handled = composerCommandKeyHandler({
      keybindings,
      getShortcutContext,
      sendShortcut: settings.sendShortcut,
      composerRichTextEnabled: settings.composerRichTextEnabled,
      composerListAssist: settings.composerListAssist,
      routeKind,
      phase,
      canSteer,
      followUpBehavior,
      isSoftwareKeyboardOpen,
      hasSoftwareKeyboard,
      isLiteralPendingAnswer,
      readPromptHistory,
      canRecallPromptHistory,
      pendingPromptHistoryRef,
      promptHistoryPositionRef,
      composerDraftTarget,
      promptRef,
      composerEditorRef,
      composerMenuItemsRef,
      activeComposerMenuItemRef,
      setComposerDraftPrompt,
      setComposerDraftThreadContexts,
      setComposerDraftEnvironmentContexts,
      setComposerCursor,
      setComposerTrigger,
      setComposerHighlightedItemId,
      dismissComposerTrigger,
      nudgeComposerMenuHighlight,
      stepMentionTab,
      onSelectComposerItem,
      resolveActiveComposerTrigger,
      readComposerSnapshot,
      applyPromptReplacement,
      submitComposer: (submitEvent, mode, intent) =>
        submitComposer(submitEvent, mode, intent, {
          fromShortcut: true,
          ctrlEnter:
            event.key === "Enter" &&
            event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.altKey,
          ...(intent === "next" ? readSendAndNextChord(event) : {}),
        }),
      promptSuggestion: offeredPromptSuggestion,
      dismissPromptSuggestion,
    })(key, event, isTaskItem);
    // The large window takes Escape for itself. Without a card the key goes on to Stop.
    if (
      !handled &&
      key === "Escape" &&
      answerSlot === null &&
      !event.repeat &&
      !event.isComposing &&
      event.keyCode !== 229
    )
      return composerRef.current?.closeQuestion() === true;
    return handled;
  };

  const {
    stashQueue,
    isStashMenuOpen,
    closeStashMenu,
    stashPulseKey,
    restoreStashEntryStable,
    deleteStashEntryStable,
    toggleStashMenuStable,
  } = useComposerStash({
    environmentId,
    linkedEnvironments,
    composerDraftTarget,
    promptRef,
    readAttachmentDraft: () => ({
      images: composerImagesRef.current,
      files: composerFilesRef.current,
    }),
    readTerminalContexts: () => composerTerminalContextsRef.current,
    routeThreadRef,
    projectSelectionRequired,
    pendingUserInputs,
    activePendingProgress,
    prompt,
    composerMenuOpen,
    isComposerCollapsedMobile,
    composerPreviewAnnotations,
    composerReviewComments,
    composerThreadContexts,
    attachmentTargetKey,
    hasPendingKeys: keys.length > 0,
    isComposerDraftTargetOpen: (key) =>
      composerMountedRef.current && composerDraftTargetKeyRef.current === key,
    composerEditorRef,
    isRevertingCheckpoint: () => isRevertingCheckpointRef.current,
    pendingThreadImportsRef,
    setComposerCursor,
    setComposerTrigger,
    importContextRecords,
    expandMobileComposer: expandMobileComposerStable,
    saveOrShowDrafts: props.drafts?.saveOrShow ?? null,
    editingQueuedMessage:
      activeEditingQueuedAttachments !== null && onMoveEditingQueuedMessageToStash
        ? {
            canMoveToStash: canMoveEditingQueuedMessageToStash === true,
            onMovedToStash: onMoveEditingQueuedMessageToStash,
          }
        : null,
  });
  const hasBlockingComposerTopDrawer = pendingUserInputs.length > 0;
  const composerControlsCollapsed = isComposerCollapsedMobile;
  // The collapsed mobile web composer keeps a second controls row inside the card.
  const showInlineRestingControls = isComposerCollapsedMobile;
  const composerControlsHidden = showInlineRestingControls && !restingControlsVisible;
  // Popovers and menus stack above app modals, so one left open would cover Settings or Usage.
  const composerMenusClosed = composerControlsHidden || hiddenThread || speechInput.freezesEditor;
  if (composerMenusClosed && isComposerModelPickerOpen) {
    setIsComposerModelPickerOpen(false);
  }
  const collapsedComposerImagePreviews =
    standaloneComposerImages.length > 0 ? (
      <ComposerRestingImagePreviews
        images={standaloneComposerImages}
        allImages={composerImages}
        resolvedTheme={resolvedTheme}
        onExpandImage={onExpandImage}
        onCopySnapshot={copyComposerSnapshotStable}
        onSaveImageEdit={saveComposerImageEditStable}
        onShowMore={expandMobileComposer}
      />
    ) : null;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const composerMainSurfaceRef = useComposerRestingTransition(
    composerControlsCollapsed,
    restingComposerControlsRef,
    onComposerOverlayHeightChange,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const questionIsFolded = pendingUserInputs.length === 0 && incomingPendingUserInputs.length > 0;
  useFoldedCardRoom(composerMainSurfaceRef, questionIsFolded && answerSlot === null);
  const restingHiddenBlockCount = showInlineRestingControls
    ? restingControlsHiddenBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsHiddenBlockCount;
  const iconOnlyBlockCount = showInlineRestingControls
    ? restingControlsIconOnlyBlockCount
    : composerControlsCollapsed
      ? 0
      : expandedControlsIconOnlyBlockCount;
  const composerControls = (
    <RuntimeModeLimitsTargetContext value={runtimeModeLimitsFor}>
      <ComposerControlsBar
        environmentId={environmentId}
        workspaceCwd={gitCwd}
        routeKind={typeof composerDraftTarget === "string" ? "draft" : routeKind}
        routeThreadRef={routeThreadRef}
        draftId={typeof composerDraftTarget === "string" ? composerDraftTarget : draftId}
        selectedProvider={selectedProvider}
        selectedInstanceId={selectedInstanceId}
        selectedModel={selectedModel}
        selectedProviderModels={selectedProviderModels}
        composerModelOptions={composerModelOptions}
        reportedModelSelection={reportedModelSelection}
        promptUltrathink={promptUltrathink}
        onPromptEdit={editPromptFromTraitsStable}
        compatibleRuntimeMode={compatibleRuntimeMode}
        defaultRuntimeMode={props.defaultRuntimeMode}
        compatibleRuntimeModeOptions={compatibleRuntimeModeOptions}
        handleRuntimeModeChange={handleRuntimeModeChange}
        composerControlsCollapsed={composerControlsCollapsed}
        effortDisplay={settings.effortDisplay}
        permissionsShownInStrip={props.permissionsShownInStrip}
        composerControlsHidden={composerMenusClosed}
        restingHiddenBlockCount={restingHiddenBlockCount}
        iconOnlyBlockCount={iconOnlyBlockCount}
        showProviderUnavailable={showProviderUnavailable}
        providerSetupInstanceId={providerSetupInstanceId}
        onOpenProviderSetup={onOpenProviderSetup}
        onAddProvider={canAddProvider ? openAddProvider : undefined}
        providerCatalogPending={providerCatalogPending}
        isSendBusy={isSendBusy}
        multipleModelsEnabled={routeKind === "draft" && supportsMultipleModels}
        multipleModelSelections={multipleModelSelections}
        onMultipleModelSelectionsChange={handleMultipleModelSelectionsChangeStable}
        selectedModelSelection={selectedModelSelection}
        onProviderModelSelect={onProviderModelSelect}
        activeThreadModelSelection={activeThreadModelSelection}
        selectedModelForPickerWithCustomFallback={selectedModelForPickerWithCustomFallback}
        lockedProvider={lockedProvider}
        lockedContinuationGroupKey={lockedContinuationGroupKey}
        providerInstanceEntries={providerInstanceEntries}
        keybindings={keybindings}
        modelOptionsByInstance={modelOptionsByInstance}
        terminalOpen={terminalOpen}
        modelPickerOpen={isComposerModelPickerOpen}
        onModelPickerOpenChange={setIsComposerModelPickerOpen}
        modelPickerIconClassName={composerProviderState.modelPickerIconClassName}
        getModelDisabledReason={getModelDisabledReason}
      />
    </RuntimeModeLimitsTargetContext>
  );
  // An open question owns the space above the composer. Only a machine problem,
  // which is why an answer could not go through, stays beside it.
  const replyTo = composerDraft?.replyTo ?? null;
  // A send waits for compressing images, so they count as attached.
  const holdsNoAttachedContext =
    composerImages.length + composerFiles.length + allPreparingComposerImages.length === 0 &&
    composerSendState.sendableTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0 &&
    composerThreadContexts.length === 0 &&
    composerEnvironmentContexts.length === 0;
  const codexFeedbackOffered = selectedProvider === "codex" && multipleModelSelections === null;
  const commandRunsLocally = composerRunsDraftLocally({
    text: prompt,
    commandText: composerSendState.trimmedPrompt,
    holdsOnlyText: holdsNoAttachedContext && replyTo === null,
    sideChat: props.sideChatAvailable === true || (props.sideChatDisabledReason ?? null) !== null,
    usageLimits:
      props.onUsageLimitsCommand !== undefined && !composerDraftHasNonPromptContent(composerDraft),
    codexFeedback: codexFeedbackOffered,
    fork:
      !isEditingQueuedMessage &&
      pendingApprovals.length === 0 &&
      incomingActiveUserInput === null &&
      !composerDraftHasNonPromptContent(composerDraft),
    freshSession: props.onFreshSession !== undefined,
  });
  // `/feedback` runs with a pending reply too, which then stays in the bar.
  const feedbackRunsLocally =
    codexFeedbackOffered &&
    holdsNoAttachedContext &&
    parseCodexFeedbackCommand(composerSendState.trimmedPrompt) !== null;
  const draftRunsLocally = commandRunsLocally || feedbackRunsLocally;
  const replyBannerItems: readonly ComposerBannerStackItem[] = replyTo
    ? [
        {
          id: "reply-to",
          variant: "default",
          icon: <ReplyIcon />,
          title: replyTo.subagents
            ? gt`Replying to ${{ titles: replyTo.subagents.map((subagent) => subagent.title).join(", ") }}`
            : gt({ context: "banner title; the message being replied to follows" })`Replying to`,
          description: (
            <button
              type="button"
              className="cursor-pointer hover:text-foreground"
              onClick={() => {
                const { citation } = replyTo;
                const source = readThreadShell(
                  scopeThreadRef(citation.environmentId, citation.threadId),
                );
                openAssistantCitation(navigate, citation, sideChatParentId(source));
              }}
            >
              {assistantCitationLabel(replyTo.citation)}
            </button>
          ),
          dismissLabel: gt`Cancel reply`,
          ...(!speechInput.freezesEditor && {
            onDismiss: () => setComposerDraftReplyTo(composerDraftTarget, null),
          }),
        },
      ]
    : [];
  const bannerItems: readonly ComposerBannerStackItem[] =
    runtimeModeCeilingDenial === undefined || activePendingProgress
      ? [...props.bannerItems, ...replyBannerItems]
      : [
          ...props.bannerItems,
          ...replyBannerItems,
          {
            id: "managed-runtime-mode",
            variant: "warning",
            icon: <BuildingIcon />,
            title: runtimeModeCeilingDenial,
            ...(runtimeModeCeilingFallback === undefined
              ? {}
              : {
                  actions: (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => handleRuntimeModeChange(runtimeModeCeilingFallback)}
                    >
                      <T>
                        Switch to{" "}
                        <Var>{m(runtimeModeConfig[runtimeModeCeilingFallback].label)}</Var>
                      </T>
                    </Button>
                  ),
                }),
          },
        ];
  const shelfItems = hasBlockingComposerTopDrawer
    ? bannerItems.filter(
        (item) =>
          item.id === HELD_COMPOSER_SEND_BANNER_ID ||
          (item.group === "environment" &&
            (item.variant === "error" || item.variant === "warning")),
      )
    : bannerItems;

  const acceptsComposerText =
    !activePendingIsResponding &&
    !isChoiceOnlyPendingQuestion &&
    (pendingUserInputs.length === 0 || Boolean(activePendingProgress?.activeQuestion)) &&
    !projectSelectionRequired;
  const canInsertComposerText = acceptsComposerText && !speechInput.freezesEditor;

  const focusAnswerStable = useStableCallback(() => {
    if (canInsertComposerText) composerEditorRef.current?.focusAtEnd();
  });
  const focusBoxAtCaret = useStableCallback(() => {
    if (canInsertComposerText) composerEditorRef.current?.focusAt(composerCursor);
  });
  const toggleQuestion = useStableCallback((requestId: RuntimeRequestId) => {
    onTogglePendingUserInput(requestId);
    // By then the box shows the other text, with its caret set.
    view.requestAnimationFrame(() => focusBoxAtCaret());
  });
  // The question the agent waits for comes first in the list.
  const toggleableRequestId =
    activePendingUserInput?.requestId ?? incomingPendingUserInputs[0]?.requestId ?? null;
  const switchToOrFromAnswer = useStableCallback(() => {
    if (toggleableRequestId !== null) toggleQuestion(toggleableRequestId);
  });
  // In the question's own window there is only the answer to write; folding it leads to the message.
  const answerSwitch =
    answerSlot === null &&
    toggleableRequestId !== null &&
    (activePendingUserInput !== null || canOperateThread)
      ? { isOpen: activePendingUserInput !== null, onSwitch: switchToOrFromAnswer }
      : null;
  const toggleQuestionByKey = useStableCallback((event: KeyboardEvent) => {
    if (toggleableRequestId === null) return false;
    if (!event.repeat) toggleQuestion(toggleableRequestId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the shortcut between a question and the message while the composer is mounted
  useEffect(() => {
    if (hiddenThread) return;
    return registerCommands(
      { "composer.toggleQuestion": toggleQuestionByKey },
      {
        capture: true,
        view,
        when: (event) => isSideChatShortcutTarget(event.target) === backgroundThread,
      },
    );
  }, [hiddenThread, backgroundThread, toggleQuestionByKey, view]);
  const activeQuestionId = activePendingProgress?.activeQuestion?.id;
  const hadAnswerSlotRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the keyboard into the message box when a question's large window opens, shows its next question or is gone
  useEffect(() => {
    if (answerSlot === null) {
      if (!hadAnswerSlotRef.current) return;
      hadAnswerSlotRef.current = false;
      const frame = view.requestAnimationFrame(() => {
        if (view.document.activeElement === view.document.body) focusBoxAtCaret();
      });
      return () => view.cancelAnimationFrame(frame);
    }
    hadAnswerSlotRef.current = true;
    if (activeQuestionId === undefined) return;
    if (answerSlot.ownerDocument.defaultView?.matchMedia("(pointer: coarse)").matches) return;
    focusAnswerStable();
  }, [activeQuestionId, answerSlot, focusAnswerStable, focusBoxAtCaret, view]);

  const readLiveComposerSelection = (): { start: number; end: number } => {
    const prompt = promptRef.current;
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      if (editorSnapshot.value === prompt) {
        return (
          composerEditorRef.current?.readSelectionRange() ?? {
            start: editorSnapshot.expandedCursor,
            end: editorSnapshot.expandedCursor,
          }
        );
      }
      const pending = pendingPromptCursorRef.current;
      const cursor =
        pending?.targetKey === attachmentTargetKeyRef.current && pending.prompt === prompt
          ? pending.expandedCursor
          : prompt.length;
      return { start: cursor, end: cursor };
    }
    const cursor = readComposerSnapshot().expandedCursor;
    return { start: cursor, end: cursor };
  };

  const importPasteBesideBox = (paste: PastedComposerClipboard) => {
    // As in the editor: what was there before the paste, or on its way, does not leave with its undo.
    const before = new Set<string>([
      ...composerContextRecords.keys(),
      ...collectInlineContextIds(promptRef.current),
    ]);
    const imported = importPastedComposerText(paste, importContextFragment);
    return { ...imported, pictureIds: imported.pictureIds.filter((id) => !before.has(id)) };
  };

  const insertComposerText = (
    text: string,
    /** A number is an expanded prompt offset. */
    position: "cursor" | "end" | number,
    options?: {
      ensureLeadingBoundary?: boolean;
      newComment?: NewCitationComment | undefined;
      reservedDraftKey?: string;
      clipboardPaste?: PastedComposerClipboard;
      focus?: boolean;
    },
  ): boolean => {
    if (
      text.length === 0 ||
      !acceptsComposerText ||
      (speechInput.freezesEditor && options?.reservedDraftKey !== attachmentTargetKey) ||
      (options?.newComment && !composerEditorRef.current)
    ) {
      return false;
    }
    if (options?.clipboardPaste) {
      const imported = importPasteBesideBox(options.clipboardPaste);
      text = imported.text;
      composerEditorRef.current?.notePictures(imported.pictureIds, true);
    }
    const prompt = promptRef.current;
    const cursor =
      position === "cursor"
        ? readLiveComposerSelection().start
        : position === "end"
          ? prompt.length
          : position;
    const boundary = options?.ensureLeadingBoundary ? leadingBoundary(prompt, cursor) : "";
    const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, cursor, text);
    return applyPromptReplacement(
      cursor,
      rangeEnd,
      `${boundary}${text}`,
      options?.newComment
        ? {
            citationComment: {
              citationStart: cursor + boundary.length,
              sourceAnchor: options.newComment.anchor,
              onKept: options.newComment.onKept,
              insertedSpaces: { before: boundary !== "", after: rangeEnd === cursor },
            },
            focusEditorAfterReplace: false,
          }
        : options?.focus === false
          ? { focusEditorAfterReplace: false }
          : undefined,
    );
  };
  const insertComposerTextStable = useStableCallback(insertComposerText);

  const retirePictures = (replaced: ReadonlyArray<string>) => {
    const inNotes = new Set<string>([
      ...Object.values(readOptionNotes()).flatMap(({ text }) => collectInlineContextIds(text)),
      ...readSavedContextIds(promptRef.current),
      ...readCommentContextIds(),
    ]);
    const { images, queuedIds } = retireReplacedPictures({
      replaced: replaced.filter((contextId) => !inNotes.has(contextId)),
      prompt: promptRef.current,
      images: picturesIn(attachmentDraftTarget),
      queued: activeEditingQueuedAttachments ?? [],
      swapped: retainedContextPayloads.swappedImages,
    });
    images.forEach(removeComposerImageFromDraft);
    queuedIds.forEach((id) => onRemoveEditingQueuedAttachment(id));
  };
  const insertAttachmentReferences = (
    references: ReadonlyArray<ComposerContextReference>,
    selection?: { start: number; end: number },
    pendingInsertion?: ComposerAttachmentInsertion,
    focus = true,
    arrive = true,
  ): boolean => {
    if (references.length === 0) return false;
    const newPictureIds = arrive
      ? references.filter(({ kind }) => kind === "image").map(({ contextId }) => contextId)
      : [];
    // A file stays beside an answer, and so does what ends up in another draft by now. Falling
    // back to the thread prompt would hide it behind a reference the question never shows.
    if (questionAttachmentTarget) {
      if (isLiteralPendingAnswer || references.some(({ kind }) => kind !== "image")) return false;
      if (attachmentTargetKeyRef.current !== attachmentTargetKey) return false;
      if (!pendingInsertion?.insert(references, arrive)) return false;
      retirePictures(pendingInsertion.replacedPictures());
      return true;
    }
    return insertAttachmentReferencesForDraft({
      target: composerDraftTarget,
      liveAttachmentTargetKey: attachmentTargetKeyRef.current,
      references,
      insertReferences: () => {
        if (pendingInsertion?.insert(references, arrive)) {
          retirePictures(pendingInsertion.replacedPictures());
          return true;
        }
        composerEditorRef.current?.notePictures(newPictureIds, true);
        if (selection) {
          const edit = inlineContextReferenceReplacement(promptRef.current, selection, references);
          return applyPromptReplacementStable(edit.start, edit.end, edit.text, {
            focusEditorAfterReplace: focus,
          });
        }
        const text = references.map(formatInlineContextReference).join(" ");
        const inserted = insertComposerTextStable(`${text} `, "cursor", {
          ensureLeadingBoundary: true,
          focus,
        });
        if (!inserted) {
          setPrompt(ensureInlineContextReferences(promptRef.current, references));
        }
        return true;
      },
    });
  };

  const namedInDraft = () =>
    collectNamedContextReferences(
      promptRef.current,
      (getComposerDraft(composerDraftTarget)?.reviewComments ?? []).map(reviewCommentContextRecord),
    );
  const nameImageInText = (reference: ComposerContextReference) => {
    if (speechInput.freezesEditor) return;
    const named = namedInDraft().find(({ contextId }) => contextId === reference.contextId);
    const editor = noteTarget?.editorRef.current ?? composerEditorRef.current;
    insertAttachmentReferences(
      [named ? { ...reference, label: named.label } : reference],
      undefined,
      editor?.captureAttachmentInsertion(),
      true,
      false,
    );
  };
  const citeHeldImage = (image: ComposerImageAttachment) => {
    const reference = imageContextReference(image, pictureNumbers.get(image.id));
    const isNamed = namedInDraft().some(({ contextId }) => contextId === reference.contextId);
    nameImageInText(reference);
    if (isNamed) (noteTarget?.editorRef.current ?? composerEditorRef.current)?.focus();
    else appAtomRegistry.set(picturesToDescribeAtom, [image.id]);
  };
  const nameImageInTextStable = useStableCallback((image: ComposerImageAttachment) =>
    nameImageInText(imageContextReference(image, pictureNumbers.get(image.id))),
  );
  const nameQueuedImageInText = (attachment: ChatImageAttachment, contextId: ComposerContextId) =>
    nameImageInText({
      ...imageContextReference(attachment, pictureNumbers.get(attachment.id)),
      contextId,
    });

  const resolveFolderTarget = (trustSavedLoopback = true) =>
    folderDropTarget({
      trustSavedLoopback,
      localEnvironmentDisabled: isLocalEnvironmentDisabled(),
      environmentId,
      primaryEnvironmentId,
      hostEnvironmentId: readHostEnvironmentId(),
      connection: readPreparedConnection(environmentId),
      isDesktopRenderer: window.desktopBridge !== undefined,
      primaryRunsInWsl:
        window.desktopBridge
          ?.getLocalEnvironmentBootstraps()
          .some(
            (bootstrap) =>
              bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID &&
              typeof bootstrap.runningDistro === "string",
          ) === true,
    });

  const resolveBackendPath = async (
    path: string,
    target: FolderDropTarget,
  ): Promise<string | null> => {
    if (typeof target === "string") return path;
    const converted = await window.desktopBridge
      ?.toLocalBackendPath(target.wslBackendId, path)
      .catch(() => null);
    return typeof converted === "string" && converted.length > 0 ? converted : null;
  };

  const canUseLocalFileFallback = (target: FolderDropTarget = resolveFolderTarget()) =>
    canFallbackLocalFileToPath({
      runtimeMode: compatibleRuntimeMode,
      runtimeModeCeilingDenial,
      runtimeModeLimits,
      canInsertComposerText: acceptsComposerText,
      target,
    });

  const createLocalFileFallbackPathResolver = () => {
    if (!canUseLocalFileFallback()) return null;
    const sharesDisk = resolveFolderTarget(false) !== "remote";
    return (file: File, replacesUpload: boolean) =>
      replacesUpload && !sharesDisk
        ? null
        : resolveLocalFilePath(file, window.desktopBridge?.getPathForFile);
  };

  const commitLocalFileFallbackPaths = (
    paths: ReadonlyArray<string>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
      readonly note?: ComposerPromptEditorHandle | undefined;
    },
    verifiedTarget?: FolderDropTarget,
  ): boolean => {
    if (
      paths.length === 0 ||
      !composerMountedRef.current ||
      attachmentTargetKeyRef.current !== options.originTargetKey ||
      !canUseLocalFileFallback(verifiedTarget)
    ) {
      return false;
    }
    const text = `${paths
      .map((path) => (isLiteralPendingAnswer ? path : serializeComposerFileLink(path)))
      .join(" ")} `;
    if (options.note) return options.note.insertText(text);
    const prompt = promptRef.current;
    const selection = options.selection ?? readLiveComposerSelection();
    const inserted = applyPromptReplacementStable(
      selection.start,
      extendReplacementRangeForTrailingSpace(prompt, selection.end, text),
      `${leadingBoundary(prompt, selection.start)}${text}`,
      options.focus === false ? { focusEditorAfterReplace: false } : undefined,
    );
    if (inserted && isComposerCollapsedMobile) expandMobileComposer();
    return inserted;
  };
  const commitLocalFileFallbackPathsStable = useStableCallback(commitLocalFileFallbackPaths);

  const insertLocalFileFallbackPaths = async (
    entries: ReadonlyArray<LocalFilePathFallbackEntry>,
    options: {
      readonly originTargetKey: string;
      readonly selection?: { start: number; end: number };
      readonly focus?: boolean;
      readonly note?: ComposerPromptEditorHandle | undefined;
    },
  ) => {
    // The editor now shows another draft, so no path goes in. A file that can upload still
    // belongs to the draft it was added to.
    const draftLeft = {
      insertedCount: 0,
      failedEntries: entries.filter((entry) => entry.file !== undefined),
      draftLeft: true,
    };
    if (!composerMountedRef.current || attachmentTargetKeyRef.current !== options.originTargetKey) {
      return draftLeft;
    }
    if (entries.length === 0) return { insertedCount: 0, failedEntries: [] };
    const target = resolveFolderTarget();
    if (!canUseLocalFileFallback(target)) {
      return { insertedCount: 0, failedEntries: entries };
    }
    const promptBeforeConvert = promptRef.current;
    const initialSelection = options.selection ?? readLiveComposerSelection();
    if (typeof target === "string") {
      const inserted = commitLocalFileFallbackPaths(
        entries.map((entry) => entry.path),
        {
          originTargetKey: options.originTargetKey,
          selection: initialSelection,
          note: options.note,
          ...(options.focus === undefined ? {} : { focus: options.focus }),
        },
        target,
      );
      return inserted
        ? { insertedCount: entries.length, failedEntries: [] }
        : { insertedCount: 0, failedEntries: entries };
    }
    cancelHeldComposerSend(options.originTargetKey);
    const converted = await Promise.all(
      entries.map((entry) => resolveBackendPath(entry.path, target)),
    );
    if (!composerMountedRef.current || attachmentTargetKeyRef.current !== options.originTargetKey) {
      return draftLeft;
    }
    const paths = converted.filter((path): path is string => path !== null);
    const failedEntries = entries.filter((_, index) => converted[index] === null);
    if (paths.length === 0) return { insertedCount: 0, failedEntries };
    const selection = promptRef.current === promptBeforeConvert ? initialSelection : undefined;
    const inserted = commitLocalFileFallbackPathsStable(paths, {
      originTargetKey: options.originTargetKey,
      note: options.note,
      ...(selection === undefined ? {} : { selection }),
      ...(options.focus === undefined ? {} : { focus: options.focus }),
    });
    return inserted
      ? { insertedCount: paths.length, failedEntries }
      : { insertedCount: 0, failedEntries: entries };
  };
  const insertLocalFileFallbackPathsStable = useStableCallback(insertLocalFileFallbackPaths);

  const { addComposerAttachments, stageComposerAttachments, prepareAgain, foldPastedText } =
    useComposerAttachmentIntake({
      activeThreadId,
      activePendingProgress,
      activePendingIsResponding,
      pendingUserInputs,
      supportsQuestionAttachments,
      isLiteralPendingAnswer,
      projectSelectionRequired,
      questionAttachmentTarget,
      attachmentTargetKey,
      attachmentDraftTarget,
      fileStagingLimit,
      indirectUploadRoute,
      describesNewPictures: settings.composerDescribePictures,
      existingImageCount: activeEditingQueuedAttachments?.filter(({ attachment }) =>
        isQueuedImageAttachment(attachment),
      ).length,
      existingAttachmentNames: activeEditingQueuedAttachments?.map(
        ({ attachment }) => attachment.name,
      ),
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerEditorRef,
      isRevertingCheckpointRef,
      setThreadError,
      countReservedAttachments,
      addComposerImage,
      addComposerImagesToDraft,
      addComposerFilesToDraft,
      insertAttachmentReferences,
      dropPicture,
      createLocalFileFallbackPathResolver,
      insertLocalFileFallbackPaths: insertLocalFileFallbackPathsStable,
    });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed intake to the undo of a removed picture
  useLayoutEffect(() => {
    prepareAgainRef.current = prepareAgain;
  });
  const retirePictureStable = useStableCallback((contextId: string) => retirePictures([contextId]));
  const replacePictureStable = useStableCallback(
    (file: File) => void addComposerAttachments([file], { describe: false }),
  );
  const openPictureMenu = (
    reference: ComposerContextReference,
    place: PictureMenuPlace,
    { id, copy }: { readonly id: string; readonly copy?: () => Promise<void> },
  ) => {
    if (speechInput.freezesEditor || isLiteralPendingAnswer) return;
    if (questionAttachmentTarget && activePendingIsResponding) return;
    const { contextId } = reference;
    const note = noteTarget?.editorRef.current ?? undefined;
    const editor = [note, composerEditorRef.current].find((candidate) =>
      candidate?.readSnapshot().contextIds.includes(contextId),
    );
    void showPictureMenu(m, place, {
      name: () => {
        nameImageInText(reference);
        (note ?? composerEditorRef.current)?.focus();
      },
      describe: () => {
        const label = composerFormRef.current?.querySelector<HTMLElement>(
          `[data-context-id="${CSS.escape(contextId)}"] [aria-haspopup="dialog"]`,
        );
        if (label) {
          label.click();
          return;
        }
        if (!note?.readSnapshot().contextIds.includes(contextId)) {
          // The label opens its window by itself once the comment that holds it is open.
          const cited = composerReviewComments.find(({ text }) => text.includes(contextId));
          const holder = cited
            ? `[data-context-id="${CSS.escape(reviewCommentContextId(cited.id))}"]`
            : `[data-assistant-citation-chip][data-markdown-copy*="${CSS.escape(contextId)}"]`;
          const quote = composerFormRef.current?.querySelector<HTMLElement>(
            `${holder} [data-citation-comment-trigger]`,
          );
          if (quote) quote.click();
          else nameImageInText(reference);
        }
        appAtomRegistry.set(picturesToDescribeAtom, [id]);
      },
      replace: editor
        ? (file) =>
            void addComposerAttachments([file], {
              describe: false,
              replacedId: contextId,
              note: editor === note ? note : undefined,
            })
        : undefined,
      copy,
    });
  };
  const openImageMenuStable = useStableCallback(
    (image: ComposerImageAttachment | PreparingComposerImage, place: PictureMenuPlace) =>
      openPictureMenu(imageContextReference(image, pictureNumbers.get(image.id)), place, {
        id: image.id,
        ...(isReadyPicture(image) ? { copy: () => copyComposerSnapshot(image.id) } : {}),
      }),
  );
  const openQueuedImageMenu = (
    attachment: ChatImageAttachment,
    contextId: ComposerContextId,
    place: PictureMenuPlace,
  ) =>
    openPictureMenu(
      { ...imageContextReference(attachment, pictureNumbers.get(attachment.id)), contextId },
      place,
      { id: attachment.id },
    );

  const composerContextActions = {
    ...composerContextActionsBase,
    expandImage: expandImageStable,
    pictureNumbers,
    replacePicture: replacePictureStable,
    retirePicture: retirePictureStable,
  };
  const addComposerAttachmentsAndFocus = (files: File[]) => {
    if (speechInput.freezesEditor) return;
    const note = noteTarget?.editorRef.current ?? undefined;
    if (note) {
      void addComposerAttachments(files, { note });
      return;
    }
    const draftKey = attachmentTargetKeyRef.current;
    // Inserting a chip refocuses the editor after the draft renders. Intake can finish after a
    // switch to another chat; leave that chat's focus alone.
    void addComposerAttachments(files).then((inserted) => {
      const sameDraft = composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
      if (!inserted && sameDraft) focusComposer();
    });
  };

  const onComposerCommandKeyStable = useStableCallback(onComposerCommandKey);
  const isPathQueryActiveStable = useStableCallback(
    () => resolveActiveComposerTrigger().trigger?.kind === "path",
  );

  const insertComposerTextAtEnd = (
    text: string,
    options?: Parameters<typeof insertComposerText>[2],
  ) => {
    const inserted = insertComposerText(text, "end", options);
    if (inserted && isComposerCollapsedMobile && options?.focus !== false) {
      // Reveal the mobile editor before its focus frame.
      expandMobileComposer();
    }
    return inserted;
  };
  const insertComposerTextAtEndStable = useStableCallback(insertComposerTextAtEnd);

  const insertComposerFolders = async (
    folders: readonly { readonly name: string; readonly path: string | null }[],
    target: FolderDropTarget,
    draftKey: string,
  ) => {
    let insertedCount = 0;
    for (const folder of folders) {
      const path = folder.path === null ? null : await resolveBackendPath(folder.path, target);
      // ChatView is reused across threads, so a slow conversion must not land in the next draft.
      if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey) return false;
      if (path === null) {
        toastManager.add({
          type: "error",
          title: gt`Couldn't get the path of "${{ name: folder.name }}"`,
          description: gt`Type the folder path with @ instead.`,
        });
        continue;
      }
      const inserted = insertComposerTextAtEndStable(`${serializeComposerFileLink(path)} `, {
        ensureLeadingBoundary: true,
        reservedDraftKey: draftKey,
      });
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt`Unable to add folder`,
          description: gt`The composer is busy; try again once it is ready.`,
        });
        break;
      }
      insertedCount += 1;
    }
    // An insert focuses the editor next frame; focusing now would write the old prompt back.
    if (insertedCount === 0) focusComposer();
    return insertedCount === folders.length;
  };

  const addFolderPaths = useStableCallback(
    (
      folders: readonly { readonly name: string; readonly path: string | null }[],
      target: FolderDropTarget,
      draftKey: string,
    ) => {
      if (speechInput.freezesEditor || attachmentTargetKeyRef.current !== draftKey) return;
      // Hold send until every conversion lands, or the folder misses the message.
      void pendingDraftWork.stageAttachment(draftKey, () =>
        insertComposerFolders(folders, target, draftKey).catch(() => false),
      );
    },
  );

  const addComposerFolders = (folders: File[]) => {
    if (speechInput.freezesEditor) return;
    const target = resolveFolderTarget();
    if (target === "remote") {
      toastManager.add({
        type: "error",
        title: gt`Folders can only be referenced on a server running on this computer`,
      });
      return;
    }
    const getPathForFile = window.desktopBridge?.getPathForFile;
    addFolderPaths(
      folders.map((folder) => ({
        name: folder.name,
        path: resolveLocalFilePath(folder, getPathForFile),
      })),
      target,
      attachmentTargetKeyRef.current,
    );
  };
  const addComposerFoldersStable = useStableCallback(addComposerFolders);

  // A synchronous IPC read on desktop; the setting only changes with a restart, so read it once.
  const [localEnvironmentDisabledAtMount] = useState(isLocalEnvironmentDisabled);
  const preparedConnection = usePreparedConnection(environmentId);
  const pickFolder = window.desktopBridge?.pickFolder;
  // The picker returns a path on this computer, so it is offered under the same rule as dropped
  // folders. It refuses to open while the local environment is off, even for a loopback server.
  const canPickLocalFolder =
    pickFolder !== undefined &&
    !localEnvironmentDisabledAtMount &&
    folderDropTarget({
      localEnvironmentDisabled: localEnvironmentDisabledAtMount,
      environmentId,
      primaryEnvironmentId,
      connection: Option.getOrNull(preparedConnection),
      isDesktopRenderer: true,
      // Only "remote" or not matters here; WSL conversion is decided when a folder is picked.
      primaryRunsInWsl: false,
    }) !== "remote";
  const pickComposerFolder = async () => {
    const target = resolveFolderTarget();
    if (!pickFolder || target === "remote") return;
    const draftKey = attachmentTargetKeyRef.current;
    // gitCwd is a path on the backend; it only names a folder here when no WSL conversion applies.
    const initialPath = target === "local" ? gitCwd : null;
    const path = await pickFolder(initialPath ? { initialPath } : undefined).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't open the folder picker` });
      return null;
    });
    if (path === null) return;
    addFolderPaths([{ name: path, path }], target, draftKey);
  };
  const pickComposerFolderStable = useStableCallback(pickComposerFolder);

  const offerToStorePastedSecret = (
    clipboard: PastedComposerClipboard,
    data: DataTransfer,
    selection: { readonly start: number; readonly end: number } | null,
  ): boolean => {
    const paste = detectPastedSecrets(readPastedPlainText(data), clipboard.text);
    if (!paste) return false;
    const [first] = paste.secrets;
    if (
      canOperateThread &&
      first &&
      paste.secrets.length === 1 &&
      !paste.text &&
      fillPendingSecretRequest(
        environmentId,
        activeThreadId ?? routeThreadRef.threadId,
        first.value,
      )
    ) {
      return true;
    }
    if (!canStorePastedSecrets) return false;
    setPendingKeys((current) => appendPendingKeys(current, paste.secrets), attachmentTargetKey);
    const { text: remaining, pictureIds } = importPasteBesideBox({
      ...clipboard,
      text: paste.text,
    });
    const replaces = selection && (remaining || selection.start !== selection.end);
    const fillsCode =
      !replaces && remaining && composerEditorRef.current?.pasteAtCodeBlockEnd(remaining);
    composerEditorRef.current?.notePictures(
      pictureIds,
      Boolean(replaces || (remaining && !fillsCode)),
    );
    if (replaces) {
      applyPromptReplacement(selection.start, selection.end, remaining);
    } else if (remaining) {
      if (!fillsCode) insertComposerTextAtEnd(remaining);
    } else {
      focusComposer();
    }
    return true;
  };
  const removeKey = useStableCallback((id: number) =>
    setPendingKeys((current) => current.filter((key) => key.id !== id)),
  );
  const pastePlainKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (item && insertComposerTextAtEnd(item.text, { ensureLeadingBoundary: true })) removeKey(id);
  });
  const renameKey = useStableCallback((id: number, name: string) => {
    setPendingKeys((current) => current.map((key) => (key.id === id ? { ...key, name } : key)));
  });
  const replaceKey = useStableCallback((id: number) => {
    const item = keys.find((key) => key.id === id);
    if (!item) return;
    const saved = pastedSecretReferenceFiles(promptRef.current).find(
      (ref) => ref.name === item.name,
    );
    if (saved) applyPromptReplacement(saved.start, saved.end, "");
    else {
      const original = keys.find((key) => key.name === item.name);
      if (original && original.id !== id) removeKey(original.id);
    }
  });
  /** `insertAt` places the references where the dialog opened, while the draft is unchanged. */
  const saveKeys = async (
    pending: typeof keys,
    insertAt?: { readonly prompt: string; readonly at: number },
  ) => {
    try {
      const saved = [];
      for (const key of pending) {
        const threadId = activeThreadId ?? routeThreadRef.threadId;
        const result = await storeKey({
          environmentId,
          input:
            key.reference === undefined
              ? { threadId, value: key.value }
              : { threadId, reference: key.reference },
        });
        if (
          !composerMountedRef.current ||
          attachmentTargetKey !== attachmentTargetKeyRef.current ||
          !isPendingKey(attachmentTargetKey, key) ||
          (draftId &&
            useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId !==
              environmentId)
        )
          return;
        if (result._tag !== "Success") {
          toastManager.add({
            type: "error",
            title: gt`Could not secure all keys. Try again.`,
            // A provider read can fail for a reason the user can fix, like a locked vault.
            ...(key.reference !== undefined && !isAtomCommandInterrupted(result)
              ? { description: secretRequestFailureMessage(squashAtomCommandFailure(result), m) }
              : {}),
          });
          break;
        }
        saved.push({ key, file: result.value.file });
      }
      const liveNames = new Set(
        pastedSecretReferenceFiles(promptRef.current).map((ref) => ref.name),
      );
      const ready = saved.filter(({ key }) => !liveNames.has(key.name));
      const references = ready.map(({ key, file }) => pastedSecretReference(key.name, file));
      const insertOptions = { ensureLeadingBoundary: true, reservedDraftKey: attachmentTargetKey };
      const text = references.join(" ") + " ";
      if (
        references.length &&
        (insertAt?.prompt === promptRef.current
          ? insertComposerTextStable(text, insertAt.at, insertOptions)
          : insertComposerTextAtEndStable(text, insertOptions))
      ) {
        const inserted = new Set(ready.map(({ key }) => key));
        setPendingKeys((current) => current.filter((key) => !inserted.has(key)));
      }
    } catch {
      toastManager.add({ type: "error", title: gt`Could not secure all keys. Try again.` });
    }
  };
  // A key added while another save runs is saved right after it instead of being left pending.
  const queuedSave = useRef<{ readonly insertAt?: Parameters<typeof saveKeys>[1] } | null>(null);
  const secureKeys = function secure(
    pending: typeof keys = keys,
    insertAt?: Parameters<typeof saveKeys>[1],
  ) {
    if (!canStorePastedSecrets || duplicateNames) return;
    if (savingRef.current) {
      queuedSave.current = insertAt === undefined ? {} : { insertAt };
      return;
    }
    savingRef.current = true;
    setSavingKeys(true);
    const draftKey = attachmentTargetKey;
    pendingDraftWork.begin(draftKey);
    void saveKeys(pending, insertAt).finally(() => {
      pendingDraftWork.end(draftKey);
      savingRef.current = false;
      setSavingKeys(false);
      const queued = queuedSave.current;
      queuedSave.current = null;
      if (queued !== null) secure(getPendingKeys(draftKey), queued.insertAt);
    });
  };
  const secureKeysStable = useStableCallback(secureKeys);
  const openAddSecret = useStableCallback(() =>
    startAddingSecret(readLiveComposerSelection().start),
  );
  // An explicitly added key is secured right away, with any keys already waiting beside it.
  const addSecret = (name: string, secret: PastedSecretSource) => {
    const insertAt = addingSecret?.insertAt;
    const key =
      "value" in secret
        ? { name, value: secret.value, text: secret.value }
        : {
            name,
            value: secret.reference.reference,
            text: secret.reference.reference,
            reference: secret.reference,
          };
    setPendingKeys((current) => appendPendingKeys(current, [key]));
    secureKeys(getPendingKeys(attachmentTargetKey), insertAt);
  };

  /** Handles files and keys for focused and unfocused pastes; `handled` means nothing is left to insert as text. */
  const routeComposerPaste = (
    clipboardData: DataTransfer,
    bypassAutoAttachment: boolean,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
    options: {
      readonly appendAtEnd?: boolean;
      readonly trusted: boolean;
      readonly note?: ComposerPromptEditorHandle;
    },
  ): { handled: true } | { handled: false; paste: PastedComposerClipboard } => {
    const { appendAtEnd = false, note } = options;
    const takeImage = !bypassAutoAttachment && wslImagePasteReader(clipboardData, options.trusted);
    if (takeImage) {
      const draftKey = attachmentTargetKeyRef.current;
      void pendingDraftWork.stageAttachment(draftKey, async () => {
        const png = await takeImage().catch(() => null);
        // An empty clipboard is a no-op and must not invalidate an already queued send.
        if (!png) return true;
        if (!composerMountedRef.current || attachmentTargetKeyRef.current !== draftKey)
          return false;
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        const file = new File([Uint8Array.from(png)], "image.png", { type: "image/png" });
        const result = await stageComposerAttachments([file], { note });
        return result.staged > 0;
      });
      return { handled: true };
    }
    const { files, folders, unreadyImages } = splitTransferredFiles(clipboardData);
    if (clipboardImageNotReady({ types: clipboardData.types, files, folders, unreadyImages })) {
      setThreadError(
        activeThreadId,
        m(msg("The pasted image has not finished copying. Paste again in a moment.")),
      );
      if (appendAtEnd) focusComposer();
      return { handled: true };
    }
    const plainText = clipboardData.getData("text/plain");
    const paste = readClipboard(bypassAutoAttachment);
    const pastedContext = Boolean(paste.context?.records.length);
    // A copied draft brings its pictures and files as records; the clipboard's copies would repeat them.
    const pastedContextHasFiles = Boolean(
      paste.context?.records.some((record) => record.kind === "image" || record.kind === "file"),
    );
    const canAttachFiles = !pastedContextHasFiles && activeThreadId !== null && files.length > 0;
    const htmlImageContent =
      canAttachFiles && plainText.length > 0
        ? clipboardHtmlImageContent(clipboardData.getData("text/html"))
        : "none";
    if (
      folders.length > 0 ||
      (canAttachFiles &&
        !pastedContext &&
        shouldHandleComposerAttachmentPaste({
          files,
          plainText,
          bypassAutoAttachment,
          htmlIsOnlyImage: htmlImageContent === "only-image",
        }))
    ) {
      if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
      if (folders.length > 0) addComposerFoldersStable(folders);
      if (files.length > 0) {
        const draftKey = attachmentTargetKeyRef.current;
        void addComposerAttachments(files, {
          skipImageInlineChip: bypassAutoAttachment,
          note,
        }).then((inserted) => {
          if (!appendAtEnd || inserted) return;
          const sameDraft =
            composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
          if (sameDraft) focusComposer();
        });
      }
      return { handled: true };
    }
    const handledKeys =
      note === undefined &&
      !bypassAutoAttachment &&
      !paste.isCitation &&
      offerToStorePastedSecret(
        paste,
        clipboardData,
        appendAtEnd ? null : readLiveComposerSelection(),
      );
    if (!pastedContextHasFiles) {
      const imagesBesideText = imagesToAttachBesidePastedText({
        files,
        plainText,
        bypassAutoAttachment,
        // Text that resolved to chips is the message, not the URL a Copy Image puts beside its <img>.
        htmlHasImageAndText:
          htmlImageContent === "image-and-text" ||
          (pastedContext && htmlImageContent === "only-image"),
      });
      if (imagesBesideText.length > 0) {
        if (appendAtEnd) composerEditorRef.current?.focusAtEnd();
        void addComposerAttachments(imagesBesideText, { note, describe: false });
      }
    }
    return handledKeys ? { handled: true } : { handled: false, paste };
  };
  const routeComposerPasteStable = useStableCallback(routeComposerPaste);

  const onComposerPaste = (
    event: React.ClipboardEvent<HTMLElement>,
    readClipboard: (plainTextOnly: boolean) => PastedComposerClipboard,
  ) => {
    if (speechInput.freezesEditor) {
      event.preventDefault();
      return;
    }
    const bypassAutoAttachment = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    const routed = routeComposerPaste(event.clipboardData, bypassAutoAttachment, readClipboard, {
      trusted: event.isTrusted,
    });
    if (routed.handled) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (routed.paste.hasCopiedContext) return;
    if (!foldPastedText(routed.paste.text, bypassAutoAttachment)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };
  // The editor is memoized; fresh closures here re-render it on every parent
  // render, which during a stream is every delta.
  const onComposerPasteStable = useStableCallback(onComposerPaste);
  const onNotePasteStable = useStableCallback(
    (...[event, readClipboard, note]: Parameters<OptionNoteTools["onPaste"]>) => {
      const { handled } = routeComposerPaste(
        event.clipboardData,
        consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef),
        readClipboard,
        { trusted: event.isTrusted, note },
      );
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
    },
  );
  const addFilesToNoteStable = useStableCallback(
    (...[files, note]: Parameters<OptionNoteTools["addFiles"]>) =>
      void addComposerAttachments(files, { note }),
  );
  const nameNewPicturesStable = useStableCallback(
    (...[files, insert]: Parameters<OptionNoteTools["nameNewPictures"]>) =>
      void addComposerAttachments(files, {
        skipImageInlineChip: true,
        describe: false,
        onPicturesPlaced: (pictures) =>
          insert(
            pictures.map(({ id, name, number, isNew }) => ({
              contextId: toKindScopedComposerContextId("image", id),
              words: standaloneComposerImages.some(({ source }) => source?.kind === "snap-shot")
                ? `"${name}"`
                : `picture ${isNew ? number : (pictureNumbers.get(id) ?? number)}`,
              isNew,
            })),
          ),
      }),
  );
  const onDiscardNoteStable = useStableCallback(
    (...[text, pictureIds]: Parameters<OptionNoteTools["onDiscard"]>) => {
      onMovePicturesStable({ pictureIds, joins: false }, text);
      if (!questionAttachmentTarget) keepNamedContext(readSavedContextIds(promptRef.current));
    },
  );
  const addNoteRecordStable = useStableCallback(
    (record: Parameters<NoteMentionTools["addRecord"]>[0]) =>
      record.kind === "thread"
        ? addComposerDraftThreadContexts(attachmentDraftTarget, [record], {
            appendReference: false,
          })
        : addComposerDraftEnvironmentContexts(composerDraftTarget, [record], {
            appendReference: false,
          }),
  );
  const insertContextReferencesAtCaret = (
    references: ReadonlyArray<ComposerContextReference>,
    options?: Parameters<ComposerContextInsertionHandler>[1],
  ): boolean =>
    insertComposerText(`${references.map(formatInlineContextReference).join(" ")} `, "cursor", {
      ensureLeadingBoundary: true,
      focus: options?.focus !== false,
      newComment: options?.comment,
    });
  const insertContextReferencesAtCaretStable = useStableCallback(insertContextReferencesAtCaret);
  const setContextInsertionHandler = useComposerDraftStore(
    (store) => store.setContextInsertionHandler,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this composer's context insertion handler in the draft store for the current target
  useEffect(() => {
    return setContextInsertionHandler(
      composerDraftTarget,
      insertContextReferencesAtCaretStable,
      () => workingWindow() === view,
    );
  }, [composerDraftTarget, insertContextReferencesAtCaretStable, setContextInsertionHandler, view]);

  // Capture drops before the editor; mention handlers own native propagation and moves.
  const composerMentionDragHandlers = makeComposerMentionDragHandlers({
    insertMentionAtEnd: (text) =>
      insertComposerTextAtEndStable(text, { ensureLeadingBoundary: true }),
    insertPullRequestAtEnd: (pullRequest) => {
      const comment = buildPullRequestReferenceContext(pullRequest);
      const inserted = insertComposerTextAtEndStable(
        `${formatInlineContextReference(reviewCommentContextReference(comment))} `,
        { ensureLeadingBoundary: true },
      );
      if (inserted) {
        addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
      }
      return inserted;
    },
    setDragActive: setIsDragOverComposer,
    onInsertRejected: () => {
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The composer is busy; try again once it is ready.`,
      });
    },
  });

  const attachDroppedThreadFile = useEffectEvent(
    async (file: File) => (await stageComposerAttachments([file])).staged > 0,
  );
  const importDroppedThread = useEffectEvent(
    async (ref: ScopedThreadRef, isActive: () => boolean) => {
      const targetKey = attachmentTargetKey;
      pendingDraftWork.begin(targetKey);
      const loadingToast = toastManager.add({
        type: "loading",
        title: gt`Loading thread context…`,
        timeout: 0,
        data: { threadRef: routeThreadRef, hideCopyButton: true },
      });
      const importResult = await settlePromise(() =>
        importComposerThreadAttachment({
          targetKey,
          pendingImports: pendingThreadImportsRef.current,
          countReservedAttachments: countReservedAttachmentsStable,
          load: async () => {
            const result = await loadThreadTranscript({
              environmentId: ref.environmentId,
              input: { threadId: ref.threadId },
            });
            if (result._tag !== "Success") {
              throw squashAtomCommandFailure(result);
            }
            return threadContextAttachment(ref.environmentId, result.value);
          },
          isActive,
          attach: attachDroppedThreadFile,
          onLimitReached: () => {
            if (activeThreadId) {
              setThreadError(
                activeThreadId,
                gt`${plural(
                  { count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS },
                  {
                    one: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
                    other: part`You can attach up to ${{ count: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
                  },
                )}`,
              );
            }
          },
        }),
      );
      if (importResult._tag === "Failure" || !importResult.value)
        invalidatePendingSubmit(targetKey);
      if (importResult._tag === "Failure" && isActive()) {
        const error = squashAtomCommandFailure(importResult);
        toastManager.add({
          type: "error",
          title: gt`Unable to read the dropped thread`,
          description:
            isEnvironmentRequestInvalidError(error) &&
            error.reason === "thread_transcript_too_large"
              ? gt`This thread exceeds the attachment size limit. Try a shorter thread.`
              : gt`Check that its environment is connected and up to date, then try again.`,
        });
      }
      toastManager.close(loadingToast);
      pendingDraftWork.end(targetKey);
    },
  );

  useThreadContextDrop(composerFormRef, environmentId, attachmentTargetKey, (refs, isActive) => {
    if (speechInput.freezesEditor) return;
    const records = refs.flatMap((ref) => {
      // The agent reads a linked machine's thread itself, like the `@` picker's; any other
      // machine's comes in as its transcript.
      if (ref.environmentId !== environmentId && !linkedEnvironments.has(ref.environmentId)) {
        void importDroppedThread(
          ref,
          () => isActive() && attachmentTargetKeyRef.current === attachmentTargetKey,
        );
        return [];
      }
      const record = droppedThreadContextRecord(ref, readThreadShell(ref));
      return record ? [record] : [];
    });
    if (records.length === 0) return;
    if (questionAttachmentTarget !== null) {
      const canAnswer =
        canOperateThread &&
        !activePendingIsResponding &&
        activePendingProgress?.activeQuestion?.allowCustomAnswer !== false;
      const text = `${records
        .map((record) => formatInlineContextReference(threadContextReference(record)))
        .join(" ")} `;
      const snapshot = readComposerSnapshotStable();
      const cursor = snapshot.expandedCursor;
      const inserted =
        canAnswer &&
        applyPromptReplacementStable(
          cursor,
          extendReplacementRangeForTrailingSpace(snapshot.value, cursor, text),
          `${leadingBoundary(snapshot.value, cursor)}${text}`,
        );
      if (!inserted) {
        toastManager.add({
          type: "error",
          title: gt`Unable to add thread`,
          description: gt`The composer is busy; try again once it is ready.`,
        });
        return;
      }
      addComposerDraftThreadContexts(questionAttachmentTarget, records, {
        appendReference: false,
      });
      if (isComposerCollapsedMobile) expandMobileComposerStable();
    } else {
      addComposerDraftThreadContexts(composerDraftTarget, records);
    }
  });

  const onComposerMentionDragLeaveCapture = (event: React.DragEvent<HTMLFormElement>) => {
    if (!dataTransferHasComposerMention(event.dataTransfer.types)) return;
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setIsDragOverComposer(false);
  };

  // Escape can cancel without dragleave; clear highlights on bubbling dragend.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window dragend listener clears the drop highlight when a drag is cancelled without dragleave
  useEffect(() => {
    if (!isDragOverComposer) return;
    const onWindowDragEnd = () => {
      setIsDragOverComposer(false);
    };
    view.addEventListener("dragend", onWindowDragEnd);
    return () => view.removeEventListener("dragend", onWindowDragEnd);
  }, [isDragOverComposer, view]);
  const handleInterruptPrimaryAction = () => {
    void onInterrupt();
  };
  const handleInterruptPrimaryActionStable = useStableCallback(handleInterruptPrimaryAction);
  const scheduleComposerCollapseCheck = () => {
    if (!isMobileViewport || mobileComposerExpandInFlightRef.current) {
      return;
    }
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
    }
    composerBlurFrameRef.current = window.requestAnimationFrame(() => {
      composerBlurFrameRef.current = null;
      if (mobileComposerExpandInFlightRef.current) {
        return;
      }
      const composerSurface = composerSurfaceRef.current;
      const composerForm = composerFormRef.current;
      const { activeElement } = view.document;
      if (isInsideRestingComposerControlScope(activeElement)) {
        return;
      }
      if (
        activeElement instanceof Node &&
        ((composerSurface && composerSurface.contains(activeElement)) ||
          (composerForm && composerForm.contains(activeElement)))
      ) {
        return;
      }
      setIsComposerFocused(false);
    });
  };
  const scheduleComposerCollapseCheckStable = useStableCallback(scheduleComposerCollapseCheck);

  // Question dismissal unmounts focused controls without firing blur.
  const activePendingUserInputRequestId = activePendingUserInput?.requestId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules the collapse check after a dismissed question unmounts focused controls without a blur
  useEffect(() => {
    if (activePendingUserInputRequestId !== null) return;
    scheduleComposerCollapseCheckStable();
  }, [activePendingUserInputRequestId, scheduleComposerCollapseCheckStable]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending blur and mobile expand animation frames when the composer unmounts
  useEffect(() => {
    return () => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
      }
      if (mobileComposerExpandFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
      }
      if (mobileComposerExpandReleaseFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
      }
    };
  }, []);

  const openModelPicker = () => {
    if (composerControlsHidden) {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      setIsComposerFocused(true);
    }
    setIsComposerModelPickerOpen(true);
  };
  const openModelPickerStable = useStableCallback(openModelPicker);

  const composerBelongsToThread = (threadRef: ScopedThreadRef) =>
    threadRef.environmentId === environmentId && threadRef.threadId === activeThreadId;

  const pasteTextAtEnd: ChatComposerHandle["pasteTextAtEnd"] = (clipboardData, options) => {
    if (!canInsertComposerText) return false;
    const shortcutArmed = consumePasteAsTextShortcut(pasteAsTextShortcutUntilRef);
    const bypassAutoAttachment = options.bypassAutoAttachment || shortcutArmed;
    const routed = routeComposerPasteStable(
      clipboardData,
      bypassAutoAttachment,
      (plainTextOnly) =>
        readPastedComposerClipboard(clipboardData, plainTextOnly, isLiteralPendingAnswer),
      { appendAtEnd: true, trusted: options.trusted },
    );
    if (routed.handled) return true;
    const paste = routed.paste;
    if (paste.text === "" && paste.context?.records.length) {
      const { pictureIds } = importPasteBesideBox(paste);
      composerEditorRef.current?.notePictures(pictureIds, false);
      focusComposer();
      return true;
    }
    if (composerEditorRef.current?.pasteAtCodeBlockEnd(readPastedPlainText(clipboardData)))
      return true;
    const promptLength = promptRef.current.length;
    if (
      !paste.hasCopiedContext &&
      foldPastedText(paste.text, bypassAutoAttachment, {
        start: promptLength,
        end: promptLength,
      })
    ) {
      focusComposer();
      return true;
    }
    return insertComposerTextAtEndStable(paste.text, { clipboardPaste: paste });
  };
  const pasteOutsideStable = useStableCallback((clipboard: DataTransfer, trusted: boolean) =>
    pasteTextAtEnd(clipboard, { bypassAutoAttachment: false, trusted }),
  );
  const citeAssistantText: ChatComposerHandle["citeAssistantText"] = (citation, sourceAnchor) =>
    insertComposerTextStable(
      formatAssistantCitationForComposer(citation, citation.comment),
      "cursor",
      {
        ensureLeadingBoundary: true,
        newComment: sourceAnchor && { anchor: sourceAnchor },
      },
    );
  const citeAssistantTextStable = useStableCallback(citeAssistantText);

  useImperativeHandle(
    composerRef,
    () => ({
      focusAtEnd: () => {
        composerEditorRef.current?.focusAtEnd();
      },
      focusAt: (cursor: number) => {
        composerEditorRef.current?.focusAt(cursor);
      },
      addDroppedFiles: addComposerAttachmentsAndFocus,
      acceptsNewAttachments: !speechInput.freezesEditor,
      attachFilesToThread: (threadRef, files, options) => {
        if (!composerBelongsToThread(threadRef)) return null;
        const draftKey = attachmentTargetKeyRef.current;
        // A preview read already claimed this draft before dictation locked new edits.
        if (speechInput.freezesEditor && options?.reservedDraftKey !== draftKey) return null;
        return stageComposerAttachments(files, options).then(({ inserted, staged, repeated }) => {
          // Intake can finish after a switch to another chat; leave that chat's caret alone.
          const sameDraft =
            composerMountedRef.current && attachmentTargetKeyRef.current === draftKey;
          if (!inserted && sameDraft && options?.focus !== false) focusComposer();
          if (!options?.describe || !sameDraft || staged > 0 || !repeated) return staged > 0;
          citeHeldImage(repeated);
          return true;
        });
      },
      getAttachmentTargetKey: () => attachmentTargetKeyRef.current,
      hasUnsavedWords: () => composerEditorRef.current?.hasUnsavedWords() ?? false,
      attachmentLimitFor: (threadRef, file) => {
        if (!composerBelongsToThread(threadRef)) return null;
        // Images are compressed during intake, so only the app ceiling applies before reading.
        if (classifyComposerAttachmentFile(file) !== "file") {
          return { maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES, indirectRoute: null };
        }
        return fileStagingLimit === null
          ? { error: gt`This server does not support file attachments.` }
          : { maxBytes: fileStagingLimit, indirectRoute: indirectUploadRoute };
      },
      attachLocalFilePathToThread: (threadRef, path) => {
        if (speechInput.freezesEditor || !composerBelongsToThread(threadRef)) return null;
        // The caller can upload instead, so the backend must be known to share this disk.
        if (resolveFolderTarget(false) === "remote") return Promise.resolve(false);
        const draftKey = attachmentTargetKeyRef.current;
        return pendingDraftWork.stageAttachment(draftKey, async () => {
          const result = await insertLocalFileFallbackPathsStable([{ path, fallbackError: "" }], {
            originTargetKey: draftKey,
          });
          return result.insertedCount > 0;
        });
      },
      addDroppedFolders: addComposerFoldersStable,
      hasPendingAttachments: () =>
        countPreparingComposerImages(attachmentTargetKey) > 0 ||
        pendingDraftWork.has(attachmentTargetKey),
      insertTextAtEnd: insertComposerTextAtEndStable,
      pasteTextAtEnd,
      citeAssistantText,
      replyToResponse: (response) => {
        // An open question owns the composer, and its answer would not carry the reply.
        if (speechInput.freezesEditor || pendingUserInputs.length > 0 || projectSelectionRequired)
          return false;
        setComposerDraftReplyTo(composerDraftTarget, response);
        focusComposer();
        return true;
      },
      openModelPicker: openModelPickerStable,
      stepReasoningEffort: (direction) => {
        if (noProviderAvailable || pendingUserInputs.length > 0 || isEditingQueuedMessage) {
          return;
        }
        const change = getComposerReasoningStep(
          {
            provider: selectedProvider,
            instanceId: selectedInstanceId,
            model: selectedModel,
            models: selectedProviderModels,
            modelOptions: composerModelOptions?.[selectedInstanceId],
            reportedModelSelection,
            prompt: promptRef.current,
            cursor: readComposerSnapshotStable().expandedCursor,
            direction,
          },
          m,
        );
        if (!change) return;
        useComposerDraftStore
          .getState()
          .setProviderModelOptions(composerDraftTarget, selectedProvider, change.modelOptions, {
            instanceId: selectedInstanceId,
            model: selectedModel,
            persistSticky: true,
          });
        applyThreadModelPick(composerDraftTarget);
        if (change.prompt !== promptRef.current) {
          applyPromptReplacementStable(0, promptRef.current.length, change.prompt, {
            expandedCursorAfterReplace: change.cursor,
          });
        }
      },
      toggleModelPicker: () => {
        if (isComposerModelPickerOpen) {
          setIsComposerModelPickerOpen(false);
        } else {
          openModelPickerStable();
        }
      },
      openControl: (command) => {
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        flushSync(() => setIsComposerFocused(true));
        const shell = composerFormRef.current?.closest('[data-slot="composer-shell"]');
        const trigger = Array.from(
          shell?.querySelectorAll<HTMLButtonElement>(
            `button[data-composer-shortcut~="${command}"]:not(:disabled)`,
          ) ?? [],
        ).find(
          (element) =>
            !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true }),
        );
        if (!trigger) return;
        if (trigger.getAttribute("aria-expanded") !== "true") closeOpenPopups();
        trigger.focus({ preventScroll: true });
        if (command === "composer.mode") markOpenToPermissions(trigger);
        if (command === "composer.effort") markOpenToEffort(trigger);
        trigger.click();
      },
      compactContext: compactThreadContextStable,
      isModelPickerOpen: () => isComposerModelPickerOpen,
      isVoiceInputActive: () => voiceInputActive,
      answerOtherWay: () => {
        if (activePendingUserInput === null) return false;
        submitComposer(
          undefined,
          resolveComposerDispatchMode({
            running: phase === "running" || phase === "connecting",
            alternateModifier: true,
            activeTurnDefault: followUpBehavior,
            canSteer,
          }),
          "alternate",
        );
        return true;
      },
      closeQuestion: () => {
        if (activePendingUserInput === null) return false;
        toggleQuestion(activePendingUserInput.requestId);
        return true;
      },
      requestStop: (options) => {
        const stop = (isComposerCollapsedMobile ? collapsedStopRef : footerStopRef).current;
        if (options?.confirm) stop?.requestEscapeStop();
        else stop?.requestStop();
        return stop !== null;
      },
      isCaretAtStart: () => {
        const range = composerEditorRef.current?.readSelectionRange();
        return range !== undefined && range.start === 0 && range.end === 0;
      },
      readSnapshot: () => {
        return readComposerSnapshotStable();
      },
      resetCursorState: (options?: {
        cursor?: number;
        prompt?: string;
        detectTrigger?: boolean;
      }) => {
        const promptForState = options?.prompt ?? promptRef.current;
        const cursor = clampCollapsedComposerCursor(
          promptForState,
          options?.cursor ?? 0,
          isLiteralPendingAnswer,
        );
        setComposerHighlightedItemId(null);
        setComposerCursor(cursor);
        resetComposerTrigger(
          options?.detectTrigger && !isLiteralPendingAnswer
            ? detectComposerTrigger(
                promptForState,
                expandCollapsedComposerCursor(promptForState, cursor),
              )
            : null,
        );
      },
      addTerminalContext: (selection: TerminalContextSelection) => {
        if (speechInput.freezesEditor || !activeThread) return;
        // Only a pasted terminal chip can join an answer; a direct selection waits for the question.
        if (activePendingProgress) {
          toastManager.add({
            type: "info",
            title: m(msg("Terminal output can't be added to a question answer.")),
            description: m(msg("Answer or dismiss the question first, then add it to chat.")),
          });
          return;
        }
        const snapshot = readComposerSnapshotStable();
        const context = {
          id: randomUUID(),
          threadId: activeThread.id,
          createdAt: new Date().toISOString(),
          ...selection,
        };
        const insertion = insertInlineContextReference(
          snapshot.value,
          snapshot.expandedCursor,
          terminalContextReference(context),
        );
        const nextCollapsedCursor = collapseExpandedComposerCursor(
          insertion.prompt,
          insertion.cursor,
        );
        const inserted = insertComposerDraftTerminalContext(
          composerDraftTarget,
          insertion.prompt,
          context,
          composerTerminalContexts.length,
        );
        if (!inserted) return;
        promptRef.current = insertion.prompt;
        setComposerCursor(nextCollapsedCursor);
        setComposerTrigger(detectComposerTrigger(insertion.prompt, insertion.cursor));
        window.requestAnimationFrame(() => {
          composerEditorRef.current?.focusAt(nextCollapsedCursor);
        });
      },
      getSendContext: () => ({
        answeringPendingUserInput: activePendingProgress !== null,
        shownPendingApprovalIds: pendingApprovals
          .map((approval) => approval.requestId)
          .filter((requestId) => !heldRequestIds.has(requestId)),
        prompt: promptRef.current,
        images: composerImagesRef.current,
        files: composerFilesRef.current,
        terminalContexts: composerTerminalContextsRef.current,
        previewAnnotations: composerPreviewAnnotations,
        // "Save and send" in the box of a comment sends before this draws the saved comment.
        reviewComments:
          getComposerDraft(composerDraftTarget)?.reviewComments ?? composerReviewComments,
        threadContexts: composerThreadContexts,
        environmentContexts: composerEnvironmentContexts,
        selectedPromptEffort,
        selectedModelSelection,
        multipleModelSelections:
          routeKind === "draft" && multipleModelSelections !== null
            ? multipleModelSelections.map((selection) =>
                selection.instanceId === selectedModelSelection.instanceId &&
                selection.model === selectedModelSelection.model
                  ? selectedModelSelection
                  : selection,
              )
            : null,
        providerAvailable:
          multipleModelSelections !== null ||
          (!noProviderAvailable && providerSendBlockReason === null),
        selectedProvider,
        selectedModel,
        selectedProviderModels,
      }),
      setMultipleModelSelections,
      getDrafts: () => props.drafts ?? null,
      sendAndCloseTab,
      validateProviderInput: (providerInput: string) => {
        const validationMessage = getComposerSubmissionValidationMessage(
          {
            prompt: promptRef.current,
            providerInput,
            submissionTarget: "provider-turn",
          },
          m,
        );
        providerInputRejectedRef.current = validationMessage !== null;
        setProviderInputSubmissionError(
          validationMessage === null
            ? null
            : {
                message: validationMessage,
                inputs: [
                  composerPreviewAnnotations,
                  composerReviewComments,
                  composerTerminalContexts,
                  promptRef.current,
                  selectedModel,
                  selectedPromptEffort,
                  selectedProvider,
                ] as const,
              },
        );
        return validationMessage === null;
      },
    }),
    [
      activeThread,
      activeThreadId,
      addComposerAttachments,
      stageComposerAttachments,
      fileStagingLimit,
      indirectUploadRoute,
      gt,
      addComposerFoldersStable,
      canInsertComposerText,
      foldPastedText,
      composerDraftTarget,
      composerModelOptions,
      isEditingQueuedMessage,
      composerCursor,
      activePendingProgress,
      pendingApprovals,
      heldRequestIds,
      composerTerminalContexts,
      insertComposerDraftTerminalContext,
      setComposerDraftReplyTo,
      insertComposerTextStable,
      insertComposerTextAtEndStable,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerTerminalContextsRef,
      composerPreviewAnnotations,
      composerReviewComments,
      composerThreadContexts,
      composerEnvironmentContexts,
      focusComposer,
      environmentId,
      primaryEnvironmentId,
      isLiteralPendingAnswer,
      pendingUserInputs.length,
      projectSelectionRequired,
      speechInput.freezesEditor,
      voiceInputActive,
      applyPromptReplacementStable,
      isComposerModelPickerOpen,
      openModelPickerStable,
      readComposerSnapshotStable,
      resetComposerTrigger,
      setComposerTrigger,
      selectedModel,
      selectedInstanceId,
      reportedModelSelection,
      selectedModelSelection,
      multipleModelSelections,
      setMultipleModelSelections,
      routeKind,
      noProviderAvailable,
      providerSendBlockReason,
      selectedPromptEffort,
      selectedProvider,
      selectedProviderModels,
      compactThreadContextStable,
      isComposerCollapsedMobile,
      routeComposerPasteStable,
    ],
  );

  const editorLikeLayout = useLayoutMode() === "vscode";
  const removeComposerImageStable = useStableCallback(removeComposerImage);
  // Built outside the form's JSX so typing, which rebuilds that JSX, leaves them cached.
  const composerAttachmentMediaRow =
    !isComposerCollapsedMobile &&
    (uncommittedSnapShotIds.length > 0 ||
      composerVideos.length > 0 ||
      standaloneComposerImages.length > 0 ||
      preparingComposerImages.length > 0) ? (
      <ComposerAttachmentMediaRow
        images={composerImages}
        expandedImages={standaloneComposerImages}
        pictureNumbers={pictureNumbers}
        preparingImages={preparingComposerImages}
        videos={composerVideos}
        pendingSnapShotAnimations={pendingSnapShotAnimations}
        pendingSnapShotIds={pendingSnapShotIds}
        uncommittedSnapShotIds={uncommittedSnapShotIds}
        nonPersistedImageIds={nonPersistedComposerImageIds}
        snapShotAnimations={settings.snapShotAnimations}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onCopySnapshot={copyComposerSnapshotStable}
        onSaveImageEdit={saveComposerImageEditStable}
        onExpandImage={onExpandImage}
        onNameImage={editorLikeLayout ? nameImageInTextStable : undefined}
        onImageMenu={openImageMenuStable}
        onFileOpen={onFileOpen}
        onRemoveImage={removeComposerImageStable}
        onRemoveFile={removeComposerFile}
      />
    ) : null;
  const composerAttachmentFileList =
    !isComposerCollapsedMobile && composerOtherFiles.length > 0 ? (
      <ComposerAttachmentFileList
        files={composerOtherFiles}
        resolvedTheme={resolvedTheme}
        supportsAttachmentUploads={supportsAttachmentUploads}
        maxFileAttachmentBytes={maxFileAttachmentBytes}
        fileStagingLimit={fileStagingLimit}
        environmentId={environmentId}
        attachmentDraftTarget={attachmentDraftTarget}
        canOperateThread={canOperateThread}
        onPreviewFile={setPreviewFileId}
        onRemoveFile={removeComposerFile}
      />
    ) : null;
  const optionNoteTools: OptionNoteTools = {
    contextRecords: composerContextRecords,
    contextActions: composerContextActions,
    isAnswer: questionAttachmentTarget !== null,
    richTextEnabled: settings.composerRichTextEnabled,
    listAssist: settings.composerListAssist,
    onPaste: onNotePasteStable,
    addFiles: addFilesToNoteStable,
    buildContextClipboardFragment: buildContextClipboardFragmentStable,
    importContextFragment: importContextFragmentStable,
    mentions: {
      search: mentionSearch,
      readPictures: mentionablePictures,
      addRecord: addNoteRecordStable,
      resolvedTheme,
    },
    nameNewPictures: nameNewPicturesStable,
    onDiscard: onDiscardNoteStable,
    onTextChange: onNoteTextChangeStable,
    onMovePictures: onMovePicturesStable,
    onFocus: setNoteTarget,
    onClose: closeNoteTarget,
  };
  const openAttachPicker = useStableCallback(() => composerAttachInputRef.current?.click());
  const addSecretFromMenu = useStableCallback(() => openAddSecret());
  const composerAttachActions =
    showComposerAttachAction && !speechInput.freezesEditor
      ? {
          onOpenPicker: openAttachPicker,
          onPickFolder: canPickLocalFolder ? pickComposerFolderStable : undefined,
          onAddSecret: canStorePastedSecrets ? addSecretFromMenu : undefined,
        }
      : null;
  const barNote = noteTarget?.ownBar ? null : noteTarget;
  const showFormatBar = showsComposerFormatBar && !isComposerCollapsedMobile;
  const composerAttachButton =
    composerAttachActions && !showFormatBar ? (
      <ComposerAttachButton {...composerAttachActions} />
    ) : null;
  const secureKeysButton =
    keys.length > 0 ? (
      <Button
        type="button"
        size="xs"
        disabled={duplicateNames || !canStorePastedSecrets || savingKeys}
        onClick={() => secureKeysStable()}
      >
        {keys.length === 1 ? gt`Secure key` : gt`Secure all (${{ count: keys.length }})`}
      </Button>
    ) : null;
  const composerEditorDisabled =
    projectSelectionRequired ||
    isChoiceOnlyPendingQuestion ||
    activePendingIsResponding ||
    speechInput.freezesEditor;
  // Resolved outside the footer's JSX: inline, the prompt becomes a dependency of the whole footer and every typed character rebuilds it.
  const enterSends = !composerRequiresModifier(settings.sendShortcut, prompt);
  const stashShortcutLabel = shortcutLabelForCommand(keybindings, "composer.stash", {
    context: { terminalFocus: false, terminalOpen, modelPickerOpen: false },
  });
  const sendAndCloseShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "composer.sendAndCloseTab",
    { context: { composerFocus: true, vscodeLayout: true } },
  );
  const alternateSendShortcutLabel = shortcutLabelForCommand(
    keybindings,
    "composer.sendAlternate",
    {
      context: {
        composerFocus: true,
        draftThreadRoute: routeKind === "draft",
        turnRunning: true,
        composerRequiresModifier: composerRequiresModifier(settings.sendShortcut, prompt),
      },
    },
  );
  const stopShortcutLabel = backgroundThread
    ? null
    : shortcutLabelForCommand(keybindings, "thread.stop", {
        context: { composerEmpty: true, turnRunning: true },
      });
  const composerSurface = (
    <div className="relative">
      <div
        data-chat-composer-main-surface="true"
        data-outlined={
          showFormatBar && answerSwitch ? (answerSwitch.isOpen ? "answer" : "message") : undefined
        }
        className={composerMainSurfaceClassName(composerProviderState.composerFrameClassName)}
        ref={composerMainSurfaceRef}
        style={composerHeightStyle(chosenHeight)}
        data-composer-box={boxKey}
        data-inline-resting-controls="true"
      >
        {isComposerCollapsedMobile ? null : (
          <ComposerResizeHandle
            surfaceRef={composerMainSurfaceRef}
            height={chosenHeight}
            onHeight={(height) => setComposerHeight(boxKey, height)}
          />
        )}
        <div
          ref={composerSurfaceRef}
          data-chat-composer-surface="true"
          data-chat-composer-mobile-collapsed={isComposerCollapsedMobile ? "true" : "false"}
          className={cn(
            "rounded-2xl transition-[background-color] duration-200",
            "in-data-[thread-context-over]:bg-accent/45 in-data-[thread-context-over]:ring-1 in-data-[thread-context-over]:ring-inset in-data-[thread-context-over]:ring-primary/70",
            isDragOverComposer ? "bg-accent/45 ring-1 ring-inset ring-primary/70" : null,
            projectSelectionRequired ? "opacity-75" : null,
            composerProviderState.composerSurfaceClassName,
          )}
        >
          {showCollapsedMobilePromptRow ? (
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <button
                type="button"
                data-chat-composer-transition-prompt="true"
                className={cn(
                  "min-w-0 flex-1 truncate bg-transparent p-0 text-left text-sm focus:outline-none",
                  prompt.trim() ? "text-foreground" : "text-placeholder",
                )}
                onPointerDown={(event) => event.preventDefault()}
                onClick={expandMobileComposerStable}
                aria-label={gt`Expand composer`}
              >
                {prompt.trim() ? (
                  <CollapsedComposerPromptPreview
                    prompt={prompt}
                    skills={selectedProviderSkills}
                    contextRecords={composerContextRecords}
                    theme={resolvedTheme}
                  />
                ) : showProviderUnavailable ? (
                  gt`Enable a provider in Settings`
                ) : prompt.length === 0 && offeredPromptSuggestion !== null ? (
                  <span dir="auto" className="block truncate text-start">
                    {offeredPromptSuggestion}
                  </span>
                ) : (
                  gt`Ask anything...`
                )}
              </button>
              {collapsedComposerImagePreviews}
              <CollapsedComposerStopAction
                key={`${environmentId}:${activeThreadId ?? "new"}`}
                canOperateThread={canOperateThread}
                canInterrupt={canInterrupt}
                stopShortcutLabel={stopShortcutLabel}
                runId={activeThread?.runtime?.activeRunId ?? null}
                onInterrupt={handleInterruptPrimaryActionStable}
                stopRef={collapsedStopRef}
              >
                <button
                  type="button"
                  data-chat-composer-transition-actions="true"
                  className={
                    plainMessageActions
                      ? PLAIN_SEND_CLASS
                      : "flex size-8 shrink-0 items-center justify-center rounded-circle bg-message-action text-message-action-foreground hover:bg-message-action-hover disabled:opacity-64"
                  }
                  disabled={collapsedComposerPrimaryActionDisabled}
                  aria-label={collapsedComposerPrimaryActionLabel}
                  aria-busy={composerSendHeld || isSendBusy || undefined}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (showResumeAction) onResume();
                    else if (props.resumeCompactionTokens !== null && !props.keepFullHistory)
                      expandMobileComposer();
                    else submitComposer();
                  }}
                >
                  {composerSendHeld || isSendBusy ? (
                    <Spinner size="sm" aria-hidden="true" />
                  ) : showResumeAction ? (
                    <PlayIcon className="size-4 fill-current" aria-hidden="true" />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M8 3L8 13M8 3L4 7M8 3L12 7"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              </CollapsedComposerStopAction>
            </div>
          ) : null}

          {showFormatBar ? (
            <ComposerFormatBar
              editor={isLiteralPendingAnswer ? null : (barNote?.editor ?? formattedEditor)}
              editorRef={barNote?.editorRef ?? composerEditorRef}
              attach={composerAttachActions}
              disabled={composerEditorDisabled || isLiteralPendingAnswer}
              answer={answerSwitch}
            />
          ) : null}
          <div
            ref={(node) => {
              setComposerMenuAnchor(node);
              const stopObserving = observeWrappedPrompt(node);
              return () => {
                setComposerMenuAnchor(null);
                stopObserving?.();
              };
            }}
            data-chat-composer-body="true"
            className={cn(
              "relative px-4 pb-2",
              "pt-3.5 sm:pt-4",
              isComposerCollapsedMobile && "hidden",
            )}
          >
            {isStashMenuOpen && !composerMenuOpen && (
              <ComposerCommandMenuLayer anchor={composerMenuAnchor} canOverflowTop>
                <ComposerStashMenu
                  environmentId={environmentId}
                  composerFormRef={composerFormRef}
                  entries={stashQueue}
                  stashShortcutLabel={stashShortcutLabel}
                  onRestore={restoreStashEntryStable}
                  onDelete={deleteStashEntryStable}
                  onClose={closeStashMenu}
                />
              </ComposerCommandMenuLayer>
            )}

            <div role="status" aria-atomic="true" className="sr-only">
              {composerSuggestionsVisible && composerMenuItems.length === 0
                ? isComposerMenuLoading
                  ? composerTriggerKind === "pull-request"
                    ? gt`Finding pull request...`
                    : composerTriggerKind === "skill" || composerTriggerKind === "slash-command"
                      ? gt`Searching workspace skills...`
                      : gt`Searching workspace files...`
                  : composerMenuEmptyState
                : ""}
            </div>
            <DeferredComposerCommandMenuLayer
              open={composerSuggestionsVisible}
              anchor={composerMenuAnchor}
            >
              {dictationPill}
              <ComposerCommandMenu
                composerFormRef={composerFormRef}
                listId={composerSuggestionListId}
                items={composerMenuItems}
                resolvedTheme={resolvedTheme}
                isLoading={isComposerMenuLoading}
                triggerKind={composerTriggerKind}
                emptyStateText={composerMenuEmptyState}
                activeItemId={activeComposerMenuItem?.id ?? null}
                onHighlightedItemChange={onComposerMenuItemHighlightedStable}
                onSelect={onSelectComposerItemStable}
                onDismiss={onDismissComposerMenuStable}
                mentionFilter={mentionFilterRow}
                onMentionQuery={onMentionQueryStable}
                onRefocus={onRefocusEditorStable}
              />
            </DeferredComposerCommandMenuLayer>

            <div className="contents" inert={speechInput.freezesEditor || undefined}>
              {!isComposerCollapsedMobile && queuedTiles && queuedTiles.length > 0 ? (
                <ComposerThumbnailRows>
                  <ComposerQueuedAttachmentRow
                    attachments={queuedTiles}
                    pictureNumbers={pictureNumbers}
                    environmentId={environmentId}
                    onNameImage={editorLikeLayout ? nameQueuedImageInText : undefined}
                    onImageMenu={openQueuedImageMenu}
                    onOpen={onFileOpen}
                    onRemove={removeQueuedAttachment}
                  />
                  {composerAttachmentMediaRow}
                </ComposerThumbnailRows>
              ) : composerAttachmentMediaRow ? (
                <ComposerThumbnailRows>{composerAttachmentMediaRow}</ComposerThumbnailRows>
              ) : null}
              {composerAttachmentFileList}
            </div>

            <div
              className={cn(
                "relative transition-opacity duration-150",
                composerSendHeld && "opacity-65",
              )}
            >
              {previewFile && !speechInput.freezesEditor ? (
                <ComposerFilePreviewDialog
                  file={previewFile}
                  environmentId={environmentId}
                  draftTarget={attachmentDraftTarget}
                  cwd={gitCwd}
                  onRemove={removeComposerFile}
                  onPreviewFileIdChange={setPreviewFileId}
                />
              ) : null}
              <ComposerContextActionsContext value={composerContextActions}>
                <OptionNoteToolsContext value={optionNoteTools}>
                  <ComposerPromptEditor
                    draftKey={composerDraftTargetKey}
                    answeringQuestion={activePendingProgress !== null}
                    // Switching threads lands focus here, so the label names the thread.
                    ariaLabel={
                      activeThread
                        ? gt`Message ${{ title: activeThread.title }}`
                        : gt({ context: "noun, label of the message input" })`Message`
                    }
                    suggestionListId={composerSuggestionListId}
                    activeSuggestionId={
                      composerSuggestionListVisible && activeComposerMenuItem
                        ? composerSuggestionOptionId(
                            composerSuggestionListId,
                            activeComposerMenuItem.id,
                          )
                        : undefined
                    }
                    editorRef={composerEditorRef}
                    richTextEnabled={settings.composerRichTextEnabled}
                    listAssist={settings.composerListAssist}
                    onEditor={setFormattedEditor}
                    literalText={isLiteralPendingAnswer}
                    isPathQueryActive={isPathQueryActiveStable}
                    value={activePendingProgress ? activePendingProgress.customAnswer : prompt}
                    cursor={composerCursor}
                    contextRecords={composerContextRecords}
                    buildContextClipboardFragment={buildContextClipboardFragmentStable}
                    importContextFragment={importContextFragmentStable}
                    skills={selectedProviderSkills}
                    className={cn(showMobilePendingAnswerActions && "max-sm:pb-12")}
                    onChange={onPromptChangeStable}
                    readUnnamedPictures={readUnnamedPicturesStable}
                    onMovePictures={onMovePicturesStable}
                    onCommandKeyDown={onComposerCommandKeyStable}
                    onPageScrollKeyDown={onPageScrollKeyDown}
                    onPageScrollKeyUp={onPageScrollKeyUp}
                    onPageScrollRelease={onPageScrollRelease}
                    onCitationSubmitAndSend={submitCitationAndSendStable}
                    onCitationDraftSave={saveCitationDraftToPromptStable}
                    citationVoiceDraft={citationVoiceDraft}
                    citationComments={citationComments}
                    onPaste={onComposerPasteStable}
                    placeholder={
                      isComposerApprovalState
                        ? activePendingApproval?.supportsFeedback
                          ? gt`Send feedback to decline this request`
                          : gt`Send a message to decline and redirect the agent`
                        : activePendingProgress
                          ? isChoiceOnlyPendingQuestion
                            ? activePendingProgress.selectedOptionValues.length > 0
                              ? activePendingProgress.isLastQuestion
                                ? gt`Press Submit to send your answer`
                                : gt`Press Next to go to the next question`
                              : gt`Choose an option above; this question takes no words`
                            : activePendingProgress.activeQuestion?.options.length === 0
                              ? gt`Type your answer`
                              : gt`Comment on the whole question`
                          : projectSelectionRequired
                            ? gt`Choose a project above to start a thread`
                            : showProviderUnavailable
                              ? gt`Enable a provider in Settings to send a message`
                              : (offeredPromptSuggestion ?? m(DEFAULT_COMPOSER_PLACEHOLDER))
                    }
                    placeholderSuffix={
                      offeredPromptSuggestion !== null ? (
                        // The placeholder ignores pointer events so clicks reach the editor; only this hint opts back in.
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={gt`Use suggested prompt`}
                          className="pointer-events-auto relative ms-2 -top-px inline-flex cursor-pointer rounded pointer-coarse:after:absolute pointer-coarse:after:left-1/2 pointer-coarse:after:top-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 [&:hover_kbd]:text-foreground"
                          onPointerDown={(event) => event.preventDefault()}
                          onClick={() => {
                            const accepted = promptSuggestionToAccept(
                              offeredPromptSuggestion,
                              promptRef.current,
                            );
                            if (accepted !== null) applyPromptReplacementStable(0, 0, accepted);
                          }}
                        >
                          <span className="pointer-coarse:hidden">
                            <Kbd dir="ltr" variant="outline">
                              ⇥ Tab
                            </Kbd>
                          </span>
                          <span
                            aria-hidden="true"
                            className="hidden h-5 items-center justify-center rounded-full border border-foreground/15 px-1.5 text-muted-foreground pointer-coarse:inline-flex"
                          >
                            <ArrowRightIcon className="size-3.5" />
                          </span>
                        </button>
                      ) : undefined
                    }
                    disabled={composerEditorDisabled}
                    workspaceUnavailable={isChoiceOnlyPendingQuestion}
                  />
                </OptionNoteToolsContext>
              </ComposerContextActionsContext>
              {showMobilePendingAnswerActions ? (
                <div
                  data-chat-composer-mobile-pending-actions="true"
                  className="absolute bottom-0 right-0 flex items-center justify-end gap-1"
                >
                  <ComposerPrimaryActions
                    compact
                    canOperateThread={canOperateThread}
                    pendingAction={pendingPrimaryAction}
                    isRunning={false}
                    canInterrupt={false}
                    isSendBusy={isSendBusy}
                    sendDisabledReason={primaryActionSendDisabledReason}
                    isEnvironmentUnavailable={primaryActionEnvironmentUnavailable}
                    isPreparingWorktree={false}
                    hasSendableContent={false}
                    preserveComposerFocusOnPointerDown
                    onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
                    onInterrupt={handleInterruptPrimaryActionStable}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {keys.length > 0 ? (
            <div className="px-3 pb-2">
              <PastedSecretChips
                items={keys}
                savedNames={savedNames}
                busy={savingKeys}
                onRemove={removeKey}
                onPlain={pastePlainKey}
                onRename={renameKey}
                onReplace={replaceKey}
              />
            </div>
          ) : null}
          <ComposerPromptLengthValidation
            message={providerInputSubmissionError?.message ?? composerSubmissionError}
          />

          {isComposerCollapsedMobile &&
          speechInput.state.phase === "idle" &&
          // A model download reports in this footer, and its failure opens the setup dialog from it.
          speechDownload === null &&
          !speechInput.setup.open ? null : (
            <div
              data-chat-composer-footer="true"
              // Submit, Previous and Compact take more room than Send, so names go earlier.
              data-wide-actions={
                pendingPrimaryAction !== null ||
                props.resumeCompactionTokens !== null ||
                keys.length > 0
                  ? ""
                  : undefined
              }
              className={cn(
                "group/composer-footer relative flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 overflow-visible px-2 pb-2",
                pendingUserInputs.length > 0 && "pt-2",
                showMobilePendingAnswerActions &&
                  keys.length === 0 &&
                  speechInput.state.phase === "idle" &&
                  "hidden sm:flex",
              )}
            >
              {/* In a narrow box names go first, then the context figure, and at last the buttons
                  that send move to a line of their own. */}
              <div
                className={editorLikeLayout ? EDITOR_COMPOSER_TOOLS_CLASS : COMPOSER_TOOLS_CLASS}
              >
                {composerAttachButton}
                {editorLikeLayout ? null : secureKeysButton}
                <div
                  ref={attachExpandedComposerControls}
                  data-chat-composer-controls="footer"
                  data-chat-composer-footer-controls="true"
                  className={cn(
                    "relative flex min-w-0 items-center gap-0.5",
                    // What describes the message stands at the left in the editor-like layout.
                    editorLikeLayout ? "justify-start" : "flex-1 justify-end",
                  )}
                >
                  {composerControls}
                </div>
                {props.contextMeter}
              </div>
              <div
                data-chat-composer-actions="right"
                data-chat-composer-transition-actions="true"
                data-chat-composer-primary-actions-compact={
                  isComposerPrimaryActionsCompact ? "true" : "false"
                }
                className={cn(
                  "ms-auto flex max-w-full flex-wrap items-center justify-end gap-2",
                  editorLikeLayout
                    ? "shrink-0"
                    : "has-data-previous-question:@max-[16rem]/composer-surface:contents",
                )}
              >
                {editorLikeLayout ? secureKeysButton : null}
                <ComposerFooterPrimaryActions
                  // Stop state belongs to one thread; the composer stays mounted across threads.
                  key={`${environmentId}:${activeThreadId ?? "new"}`}
                  compact={isComposerPrimaryActionsCompact}
                  canOperateThread={canOperateThread}
                  pendingAction={pendingPrimaryAction}
                  isRunning={(phase === "running" || phase === "connecting") && !draftRunsLocally}
                  canInterrupt={canInterrupt}
                  runId={activeThread?.runtime?.activeRunId ?? null}
                  followUpBehavior={followUpBehavior}
                  canSteer={canSteer}
                  alternateShortcutLabel={alternateSendShortcutLabel}
                  stopShortcutLabel={stopShortcutLabel}
                  voiceInputActive={voiceInputActive}
                  isSendBusy={isSendBusy}
                  isSendHeld={composerSendHeld}
                  sendDisabledReason={primaryActionSendDisabledReason}
                  isEnvironmentUnavailable={primaryActionEnvironmentUnavailable}
                  isPreparingWorktree={isPreparingWorktree}
                  hasSendableContent={hasMessageToSend || voiceInputActive}
                  canResume={showResumeAction}
                  preserveComposerFocusOnPointerDown={isMobileViewport}
                  isEditingQueuedMessage={isEditingQueuedMessage}
                  onSubmitMessage={handleSubmitMessageStable}
                  onResume={onResume}
                  onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
                  onInterrupt={handleInterruptPrimaryActionStable}
                  stopRef={footerStopRef}
                  compactBeforeSendTokens={props.resumeCompactionTokens}
                  hideCompactToggle={false}
                  keepFullHistory={props.keepFullHistory}
                  onToggleKeepFullHistory={props.onToggleKeepFullHistory}
                  sendOptions={
                    props.drafts ? (
                      <SendOptions
                        key={`${environmentId}:${activeThreadId ?? "new"}`}
                        drafts={props.drafts}
                        hasMessage={hasMessageToSend}
                        canSend={
                          !isSendBusy &&
                          !composerSendHeld &&
                          primaryActionSendDisabledReason === null &&
                          !primaryActionEnvironmentUnavailable
                        }
                        sends={
                          phase !== "running" && phase !== "connecting"
                            ? "now"
                            : canSteer && followUpBehavior === "steer"
                              ? "steer"
                              : "queue"
                        }
                        enterSends={enterSends}
                        saveShortcutLabel={stashShortcutLabel}
                        closeShortcutLabel={sendAndCloseShortcutLabel}
                        onSend={submitCitationAndSendStable}
                        onSendAndClose={sendAndCloseTab}
                        onFocusComposer={focusComposer}
                      />
                    ) : null
                  }
                >
                  {speechControls}
                  <VoiceInputSetup
                    environmentId={speechInput.transcriptionEnvironmentId}
                    open={speechInput.setup.open}
                    step={speechInput.setup.step}
                    status={speechInput.status}
                    model={speechInput.setup.model}
                    language={speechInput.setup.language}
                    downloading={speechInput.setup.downloading}
                    error={speechInput.setup.error}
                    onOpenChange={speechInput.setup.setOpen}
                    onRetryCatalog={speechInput.setup.retryCatalog}
                    onDownload={downloadSpeechModel}
                    onCancelDownload={cancelSpeechModelDownload}
                    onStartRecording={startSetupRecording}
                  />
                </ComposerFooterPrimaryActions>
              </div>
            </div>
          )}
          {showInlineRestingControls ? (
            <div className="h-8">
              <div
                ref={setInlineRestingControlsHost}
                className="absolute bottom-2 inset-x-4 min-w-0"
              >
                <div
                  ref={attachRestingComposerControls}
                  data-chat-composer-resting-controls="true"
                  aria-hidden={restingControlsVisible ? undefined : true}
                  inert={restingControlsVisible ? undefined : true}
                  className={cn(
                    "relative flex w-max min-w-0 max-w-full items-center gap-1 text-muted-foreground/70 [&_button]:text-xs!",
                    !restingControlsVisible && "invisible",
                  )}
                >
                  {composerControls}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
  const composerForm = (
    <form
      ref={composerFormRef}
      onSubmit={(event) => {
        // From a question's large window React reports one submit twice, once for each of the
        // two portals a dialog makes. The second would skip a question.
        event.stopPropagation();
        submitComposerStable(event);
      }}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          composerSendHeld &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          cancelHeldSend();
        }
      }}
      onFocusCapture={(event) => {
        const activeElement = event.target;
        if (
          activeElement instanceof Element &&
          activeElement.closest('[data-testid="composer-editor"]')
        ) {
          setNoteTarget(null);
          onTypingGuardFocus();
        }
        if (composerControlsCollapsed && isInsideRestingComposerControlScope(activeElement)) {
          return;
        }
        if (isInsideCollapsedComposerControls(activeElement)) {
          return;
        }
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        setIsComposerFocused(true);
      }}
      onBlurCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-testid="composer-editor"]')
        ) {
          pendingPromptHistoryRef.current = null;
          onTypingGuardBlur();
        }
        scheduleComposerCollapseCheck();
      }}
      onDragEnterCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragEnter(event);
      }}
      onDragOverCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragOver(event);
      }}
      onDragLeaveCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        onComposerMentionDragLeaveCapture(event);
      }}
      onDropCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDrop(event);
      }}
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
      {...threadContextDropTargetProps()}
    >
      {dictationPill === null || composerSuggestionsVisible ? null : dictationPillHost ? (
        createPortal(dictationPill, dictationPillHost)
      ) : (
        // Zero height, so the composer and its banners keep their place under the floating meter.
        <div className="relative">{dictationPill}</div>
      )}
      <ComposerBanner.Dock>
        <ComposerBanner.Column>
          <ComposerBannerStack items={shelfItems} />
          <ReadAloudBar />
          {props.queuedRuns}
          {showComposerTopDrawer ? (
            <OptionNoteToolsContext value={optionNoteTools}>
              <FileLinkOpenerContext value={openFileLinkFromChat}>
                <ComposerPendingUserInputPanel
                  pendingUserInputs={incomingPendingUserInputs}
                  activeRequestId={activePendingUserInput?.requestId ?? null}
                  cwd={gitCwd ?? undefined}
                  threadRef={routeThreadRef}
                  disabled={!canOperateThread}
                  respondingRequestIds={
                    activePendingIsResponding && activePendingUserInput
                      ? [...respondingRequestIds, activePendingUserInput.requestId]
                      : respondingRequestIds
                  }
                  answers={activePendingDraftAnswers}
                  questionIndex={activePendingQuestionIndex}
                  onToggleOption={onSelectActivePendingUserInputOption}
                  onNoteOption={onNoteActivePendingUserInputOption}
                  onDismiss={onDismissActivePendingUserInput}
                  onToggle={toggleQuestion}
                  onCite={citeAssistantTextStable}
                  onPasteOutside={pasteOutsideStable}
                  onShowQuestion={onShowActivePendingUserInputQuestion}
                  onAnswerSlot={setAnswerSlot}
                  onFocusAnswer={focusAnswerStable}
                />
              </FileLinkOpenerContext>
            </OptionNoteToolsContext>
          ) : null}
        </ComposerBanner.Column>
        <ComposerStashBadge
          count={stashQueue.length}
          menuOpen={isStashMenuOpen}
          pulseKey={stashPulseKey}
          onToggleMenu={toggleStashMenuStable}
        />
      </ComposerBanner.Dock>
      {showComposerAttachAction && !speechInput.freezesEditor ? (
        <ComposerAttachInput
          ref={composerAttachInputRef}
          onPickFiles={addComposerAttachmentsAndFocus}
        />
      ) : null}
      {answerSlot === null ? composerSurface : createPortal(composerSurface, answerSlot)}
    </form>
  );
  return (
    <>
      {composerForm}
      {addingSecret ? (
        <AddSecretDialog
          environmentId={environmentId}
          takenNames={addingSecret.takenNames}
          onAdd={addSecret}
          close={() => setAddingSecret(null)}
        />
      ) : null}
      {addProviderRequest ? (
        <Suspense fallback={null}>
          <LazyComposerAddProviderDialog
            environmentId={addProviderRequest.environmentId}
            onClose={() =>
              setAddProviderRequest((current) => (current === addProviderRequest ? null : current))
            }
          />
        </Suspense>
      ) : null}
    </>
  );
});
