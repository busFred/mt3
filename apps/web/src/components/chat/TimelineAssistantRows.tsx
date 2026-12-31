import { htmlRenderCitation } from "@t3tools/client-runtime/html-render-citation";
import { copyAssistantCitation } from "~/lib/copyCitation";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import {
  agentDelegateWorktrees,
  agentGitDirectories,
  agentWorkingDirectories,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages, Var } from "gt-react";
import { lazy, Suspense, use, useState } from "react";
import { GitForkIcon, LayoutGridIcon } from "lucide-react";
import { loadOptionalChunk } from "~/lib/chunkReloadGuard";
import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { bringHere, usePlaceElsewhere } from "~/onePlace";
import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import type { ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { ThreadFindTimelineContext } from "./ThreadFindProvider";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import {
  useAssistantMessageText,
  readEnvironmentThreadsWithFamily,
  readThreadTurnItems,
} from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { MessagePinButton } from "./MessagePins";
import { MessageReplyButton } from "./MessageReplyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { FigureAnswerContext } from "./figureContexts";
import { useFiguresAndUpdatesEnabled } from "./figuresAndUpdatesEnabled";
import { mayHoldFigure } from "./MarkdownFigureCodeBlock";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { useLayoutMode } from "../../hooks/useSettings";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import {
  TimelineRowCtx,
  TimelineRowActivityCtx,
  type TimelineRow,
  type TimelineRowSharedState,
} from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading, WorkColumnTime } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useTimelinePagePlace } from "./TimelineColumns";
import { TimelineMovableSlot } from "./timelineMovables";

const FigureWordsNotes = lazy(() => loadOptionalChunk(() => import("./FigureNotes")));

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const vscodeLayout = useLayoutMode() === "vscode";
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const emptyResponse = !row.message.streaming && text.trim().length === 0;
  const messageText = emptyResponse && !row.suppressEmptyResponse ? gt`(empty response)` : text;
  const figuresEnabled = useFiguresAndUpdatesEnabled(ctx.threadRef?.environmentId ?? null);
  const { runId } = row.message;
  const figureAnswer =
    figuresEnabled && !row.message.streaming && mayHoldFigure(text) ? { text, runId } : null;

  return (
    <div className={cn(row.inWork && workMessageClassName)}>
      <div className="relative min-w-0 flex-1 px-1 py-0.5">
        <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
        <div
          data-thread-find-text="true"
          // Read aloud follows its reply in the list, which owns scrolling.
          ref={ctx.leadingColumn ? undefined : readAloudHighlightRoot(readAloudId)}
          onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
          onMouseLeave={() => clearReadAloudHover(readAloudId)}
          onClick={(event) => {
            const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
            if (reading)
              void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
          }}
        >
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <FigureAnswerContext value={figureAnswer}>
              <ChatMarkdown
                text={messageText}
                // Adding offsets only at completion replaces static list HTML and clears selections.
                speechOffsets={ctx.readAloudEnabled && !emptyResponse}
                renderInsights
                previewMarkdownFences
                cwd={ctx.markdownCwd}
                agentDirectories={() => {
                  const { threadRef, markdownCwd } = ctx;
                  const reply = row.projectedItem;
                  if (!threadRef || !reply || !markdownCwd) return { worked: [] };
                  const items = readThreadTurnItems(threadRef);
                  const visited = agentWorkingDirectories(items, reply, markdownCwd);
                  return {
                    git: () =>
                      agentGitDirectories(items, reply, markdownCwd, [markdownCwd, ...visited]),
                    worked: [
                      () => visited,
                      async () =>
                        agentDelegateWorktrees(
                          items,
                          reply,
                          [markdownCwd, ...visited],
                          await readEnvironmentThreadsWithFamily(
                            threadRef.environmentId,
                            reply.sourceThreadId,
                          ),
                        ),
                    ],
                  };
                }}
                threadRef={ctx.threadRef ?? undefined}
                isStreaming={Boolean(row.message.streaming)}
                streamingId={row.message.id}
                lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
                skills={ctx.skills}
                headingLevelOffset={MESSAGE_HEADING_LEVEL}
                onUseArtifactTemplate={ctx.onUseArtifactTemplate}
                onRunShellCommand={ctx.onRunShellCommand}
                onImageExpand={ctx.onImageExpand}
                mediaSizes={row.message.mediaSizes}
              />
            </FigureAnswerContext>
          </AssistantCitationSource>
        </div>
        {figureAnswer ? (
          <FigureAnswerContext value={figureAnswer}>
            <Suspense fallback={null}>
              <FigureWordsNotes />
            </Suspense>
          </FigureAnswerContext>
        ) : null}
        {!row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {vscodeLayout &&
        !row.inWork &&
        !row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        !row.message.streaming &&
        !emptyResponse ? (
          <MidTurnMessageTime at={row.message.updatedAt} />
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
          />
        ) : null}
      </div>
      {row.inWork ? (
        <MessageColumnTime
          at={row.message.streaming || emptyResponse ? null : row.message.updatedAt}
        />
      ) : null}
    </div>
  );
}

const workMessageClassName = "flex gap-2 pe-0.5";

function MessageColumnTime({ at }: { readonly at: string | null }) {
  const { timestampFormat } = use(TimelineRowCtx);
  return (
    <div className="flex shrink-0 items-start pt-0.5">
      <WorkColumnTime createdAt={at} timestampFormat={timestampFormat} />
    </div>
  );
}

/** A phone Home Screen widget an agent saved; only the mobile app can place it. */
export function HomeWidgetTimelineRow() {
  return (
    <div className="mx-1 flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
      <LayoutGridIcon className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="font-medium">
          <T>Home Screen widget</T>
        </p>
        <p className="text-muted-foreground text-xs">
          <T>
            Home Screen widgets aren't supported on this platform. The next version of the T3 Code
            phone app can add this widget.
          </T>
        </p>
      </div>
    </div>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const vscodeLayout = useLayoutMode() === "vscode";

  const message = (
    <div className="min-w-0 flex-1 px-1 py-0.5">
      <MessageAuthorHeading>T3 Code</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
      {vscodeLayout && !row.inWork ? <MidTurnMessageTime at={row.createdAt} /> : null}
    </div>
  );
  return (
    <div className={cn(row.inWork && workMessageClassName)}>
      {message}
      {row.inWork ? <MessageColumnTime at={row.createdAt} /> : null}
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  showCopyButton,
  copyStreaming,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  showCopyButton: boolean;
  copyStreaming: boolean;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className={cn("flex items-center gap-2 text-xs tabular-nums", className)}>
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <MessageReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      <MessagePinButton message={message} />
      {!copyStreaming && message.text?.trim() && (
        <ReadAloudButton
          id={`${ctx.routeThreadKey}:${message.id}`}
          text={message.text}
          environmentId={ctx.activeThreadEnvironmentId}
          windowsDrivePaths={ctx.windowsDrivePaths}
        />
      )}
      {!message.streaming && <AssistantMessageTime at={message.updatedAt} />}
    </div>
  );
}

function AssistantMessageTime({
  at,
  className,
}: {
  readonly at: string;
  readonly className?: string;
}) {
  const { timestampFormat } = use(TimelineRowCtx);
  const m = useMessages();
  return (
    <SharedTooltipTrigger
      render={<p className={cn("text-muted-foreground text-xs tabular-nums", className)} />}
      label={formatChatTimestampTooltip(at, timestampFormat, m)}
    >
      {formatDayAwareTimestamp(at, timestampFormat)}
    </SharedTooltipTrigger>
  );
}

/** The time under a message in the middle of a turn, in the space the row keeps below its text. */
function MidTurnMessageTime({ at }: { readonly at: string }) {
  return <AssistantMessageTime at={at} className="-mb-2 w-fit leading-4" />;
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
        citationSource={{
          messageId: MessageId.make(row.id),
          ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
          itemKey: row.id,
          request: ctx.citationRequest,
          listRef: ctx.listRef,
        }}
      />
    </div>
  );
}

/** With several columns the row stands in for its page, which moves between its copies. */
function MovableInPlace({ rowId }: { rowId: string }) {
  const { columns } = use(TimelineRowCtx);
  return columns ? <MovablePlace {...columns} rowId={rowId} /> : null;
}

function MovablePlace({
  controller,
  movables,
  rowId,
}: NonNullable<TimelineRowSharedState["columns"]> & { rowId: string }) {
  const place = useTimelinePagePlace(controller, rowId);
  return <TimelineMovableSlot movables={movables} rowId={rowId} {...place} />;
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const { columns, renderHtmlRender } = use(TimelineRowCtx);
  return columns && !renderHtmlRender ? (
    <MovableInPlace rowId={row.id} />
  ) : (
    <HtmlRenderTimelinePage row={row} />
  );
}

export function HtmlRenderTimelinePage({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const active = use(ThreadFindTimelineContext)?.activeFindMatch?.entryId === row.id;
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);
  const { threadRef } = ctx;
  const selectionAction = (action: typeof ctx.onCiteAssistantText) =>
    threadRef && action
      ? (text: string) => action(htmlRenderCitation(threadRef, row.id, text))
      : undefined;

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane relative min-w-0 px-1">
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        itemKey={row.id}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
        textInFrame
      >
        <HtmlRenderFrame
          onCite={selectionAction(ctx.onCiteAssistantText)}
          onCopyCitation={
            threadRef && ctx.onCiteAssistantText
              ? (text, options) =>
                  copyAssistantCitation(htmlRenderCitation(threadRef, row.id, text), options)
              : undefined
          }
          onAskInSideChat={selectionAction(ctx.onAskAssistantTextInSideChat)}
          key={row.htmlRender.attachmentId}
          environmentId={ctx.activeThreadEnvironmentId}
          htmlRender={row.htmlRender}
          threadRef={ctx.threadRef ?? undefined}
          onFullscreenChange={onFullscreenChange}
        />
      </AssistantCitationSource>
      {/* The highlight observer needs a data-thread-find-text node to notice this row mounting. */}
      <span
        aria-hidden
        data-thread-find-text
        data-thread-find-visual
        className={cn(
          "pointer-events-none absolute inset-0 rounded-md",
          active &&
            "outline-2 outline-(color:--app-theme-search-match-active-background,oklch(0.774202_0.151946_74.331))",
        )}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  return use(TimelineRowCtx).columns ? (
    <MovableInPlace rowId={row.id} />
  ) : (
    <McpAppTimelineApp row={row} />
  );
}

export function McpAppTimelineApp({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);
  const view = useOwnerWindow();
  const placeKey = `${ctx.activeThreadEnvironmentId}:app:${row.mcpApp.attachmentId}`;
  const elsewhere = usePlaceElsewhere(placeKey);

  if (elsewhere !== null && elsewhere !== view) {
    return (
      <div className="mx-1 flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-muted-foreground text-xs">
        <span>
          <T>
            The <Var>{row.mcpApp.server}</Var> app is open in another window
          </T>
        </span>
        <Button size="xs" variant="ghost" onClick={() => bringHere(placeKey, view)}>
          <T>Show here</T>
        </Button>
      </div>
    );
  }
  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}
