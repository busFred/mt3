import {
  CommandId,
  MessageId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { firstLineTitle } from "../../firstLineTitle.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { dispatchFailure, newCommandId, readThread } from "../../threadAccess.ts";
import { htmlRenderFailure, pageSource } from "../html/handlers.ts";
import { splitQuestionContext, isContextOfSeveralQuestions } from "./questionContext.ts";
import { ASK_USER_SHOWING, MessageToolkit } from "./tools.ts";

const SIDE_CHAT_TITLE_MAX = 80;

/** The card's first frame; the page's own height replaces it once it has loaded. */
const PAGE_HEIGHT = 480;

// Pages are stored now, so the card still shows them when their files are gone the next day.
const storeContext = Effect.fn("MessageToolkit.storeContext")(function* (
  threadId: ThreadId,
  markdown: string,
) {
  const htmlRender = yield* HtmlRender.HtmlRender;
  return yield* Effect.forEach(splitQuestionContext(markdown), (piece) =>
    Effect.gen(function* () {
      if (piece.type === "markdown") return piece;
      const source = yield* pageSource({ path: piece.path });
      const { heights, ...reference } = yield* htmlRender
        .publish({ ...source, threadId, title: piece.title, height: PAGE_HEIGHT })
        .pipe(Effect.mapError(htmlRenderFailure));
      return {
        type: "html" as const,
        ...reference,
        ...(heights === undefined
          ? {}
          : { heights: heights.map(([width, height]): [number, number] => [width, height]) }),
      };
    }),
  );
});

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.succeed({
      sentMessage: input.message,
      message: "Shown to the user. Don't repeat it.",
    }),
  ),
  ask_user: McpToolAccess.actsAsCaller((input, activeRunId) =>
    Effect.gen(function* () {
      const { threads, projection } = yield* readThread();
      if (isDelegatedAppThread(projection.thread)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "A subagent does not ask the user. Put the question, or what you assumed, in your result.",
        });
      }
      const { itemId: openCardId, questions: asked, withdraw } = input;
      if (openCardId !== undefined && asked === undefined) {
        // Exactly one of the two, so nothing the agent passed is left out without a word.
        if (
          (input.context === undefined) === (withdraw === undefined) ||
          (withdraw !== undefined && input.questionNumber !== undefined)
        ) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "With `itemId`, pass either `context`, to replace it on that card, or `withdraw`, to close that card.",
          });
        }
        if (withdraw !== undefined) {
          yield* threads
            .dispatch({
              type: "user_input_request.withdraw",
              commandId: yield* newCommandId(),
              threadId: projection.thread.id,
              turnItemId: openCardId,
              reason: withdraw,
            })
            .pipe(Effect.mapError(dispatchFailure));
          return {
            itemId: openCardId,
            message: "The card is withdrawn, and the user sees why. It decided nothing.",
          };
        }
        const { turnItems } = (yield* readThread(undefined, ["turnItems"])).projection;
        const card = turnItems.find((item) => item.id === openCardId);
        if (
          card?.type !== "user_input_request" ||
          card.responseMode !== "message" ||
          card.status !== "waiting"
        ) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "This thread has no open card with that itemId. It may be answered or dismissed.",
          });
        }
        const question =
          input.questionNumber === undefined ? undefined : card.questions[input.questionNumber - 1];
        if (input.questionNumber !== undefined && question === undefined) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `That card has ${card.questions.length} question(s).`,
          });
        }
        yield* threads
          .dispatch({
            type: "user_input_request.context.replace",
            commandId: yield* newCommandId(),
            threadId: projection.thread.id,
            turnItemId: card.id,
            ...(question === undefined ? {} : { questionId: question.id }),
            context: yield* storeContext(projection.thread.id, input.context!),
          })
          .pipe(Effect.mapError(dispatchFailure));
        return { itemId: card.id, message: "The card shows the new context." };
      }
      if (
        asked === undefined ||
        (openCardId === undefined) !== (withdraw === undefined) ||
        input.questionNumber !== undefined
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "A new card needs `questions`. To put it in the place of an open one, add that card's `itemId` and `withdraw`.",
        });
      }
      if (activeRunId === null) {
        return yield* new OrchestratorMcpFailure({
          code: "parent_not_active",
          message:
            "A question card needs a running turn, so this once the question belongs in your reply.",
        });
      }
      if (isContextOfSeveralQuestions(input.context, asked)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "The card shows one question at a time, and `context` stays the same beside all of them. Keep one or two sentences for all of them there, and move what belongs to one question, with its pictures and pages, into that question's own `context`.",
        });
      }
      const random = yield* SecureRandom.SecureRandom;
      const key = yield* random.uuidV4();
      const itemId = TurnItemId.make(`turn-item:ask-user:${key}`);
      const context =
        input.context === undefined
          ? undefined
          : yield* storeContext(projection.thread.id, input.context);
      const questionContexts = yield* Effect.forEach(asked, (question) =>
        question.context === undefined
          ? Effect.undefined
          : storeContext(projection.thread.id, question.context),
      );
      const [first, ...rest] = asked.map((question, index) => ({
        id: String(index),
        header: question.header ?? "Question",
        question: `${question.question}\n\nUntil you answer: ${question.assumption}`,
        options: (question.options ?? []).map(({ label, description, preview }) => ({
          label,
          description: description ?? label,
          ...(preview === undefined ? {} : { preview }),
        })),
        ...(questionContexts[index] === undefined ? {} : { context: questionContexts[index] }),
        ...(question.multiSelect === undefined ? {} : { multiSelect: question.multiSelect }),
      }));
      yield* threads
        .dispatch({
          type: "user_input_request.record",
          commandId: CommandId.make(`mcp:ask-user:${key}`),
          threadId: projection.thread.id,
          runId: activeRunId,
          requestId: RuntimeRequestId.make(`ask-user:${key}`),
          turnItemId: itemId,
          questions: [first!, ...rest],
          ...(context === undefined ? {} : { context }),
          ...(openCardId === undefined || withdraw === undefined
            ? {}
            : { replaces: { turnItemId: openCardId, reason: withdraw } }),
        })
        .pipe(Effect.mapError(dispatchFailure));
      return {
        itemId,
        message: ASK_USER_SHOWING,
      };
    }),
  ),
  open_side_chat: McpToolAccess.actsAsCaller(({ question }) =>
    Effect.gen(function* () {
      const { threads, projection, scope } = yield* readThread();
      const { thread } = projection;
      if (thread.lineage.sideChat === true || isDelegatedAppThread(thread)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Side chats belong to the user's main threads, and this is a subagent or a side chat. Answer here instead.",
        });
      }
      const commandId = yield* newCommandId();
      const threadId = ThreadId.make(`${commandId}:side-chat`);
      // The first message names the side chat, as it does for one the user starts.
      const title = Array.from(firstLineTitle(question) ?? question)
        .slice(0, SIDE_CHAT_TITLE_MAX)
        .join("");
      yield* threads
        .dispatch({
          type: "thread.fork",
          commandId,
          sourceThreadId: thread.id,
          targetThreadId: threadId,
          sourcePoint: { type: "latest_stable" },
          sideChat: true,
          title,
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(Effect.mapError(dispatchFailure));
      yield* threads
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${commandId}:question`),
          threadId,
          messageId: MessageId.make(`${commandId}:question`),
          text: question,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.mapError(dispatchFailure),
          // Nobody would answer in a side chat that never got its question.
          Effect.tapError(() =>
            threads
              .dispatch({
                type: "thread.delete",
                commandId: CommandId.make(`${commandId}:discard`),
                threadId,
                onlyIfUnused: true,
              })
              .pipe(Effect.ignore({ log: true })),
          ),
        );
      return { threadId, link: McpInvocationContext.threadLinkFor(scope, threadId, title) };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
