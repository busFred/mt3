import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2QuestionContextPart,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  htmlRenderFromToolItem,
  SEND_TO_USER_TOOL_NAME,
  sentMessageFromToolItem,
} from "@t3tools/shared/toolOutput";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type * as ProjectionStore from "./ProjectionStore.ts";

type CardItem = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;
type TurnItemEvent = Extract<OrchestrationV2DomainEvent, { readonly type: "turn-item.updated" }>;
interface ToolItem {
  readonly toolName: string | null;
  readonly input?: unknown;
  readonly output?: unknown;
}

const decodeToolItem = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      toolName: Schema.String,
      input: Schema.optional(Schema.Unknown),
      output: Schema.optional(Schema.Unknown),
    }),
  ),
);

/** What a tool call showed the user, or null when it showed nothing. */
function shownPart(item: ToolItem): OrchestrationV2QuestionContextPart | null {
  const page = htmlRenderFromToolItem(item);
  if (page !== undefined) {
    const { heights, ...reference } = page;
    return {
      type: "html",
      ...reference,
      ...(heights === undefined
        ? {}
        : { heights: heights.map(([width, height]) => [width, height]) }),
    };
  }
  // The card can follow so closely that the message's own call has not reported back yet.
  const pending =
    item.output === undefined &&
    resolveT3McpToolId(item.toolName) === SEND_TO_USER_TOOL_NAME &&
    typeof item.input === "object" &&
    item.input !== null &&
    "message" in item.input &&
    typeof item.input.message === "string"
      ? item.input.message
      : undefined;
  const markdown = sentMessageFromToolItem(item) ?? pending;
  return markdown === undefined || markdown.trim() === "" ? null : { type: "markdown", markdown };
}

const shownParts = (items: Iterable<ToolItem>) =>
  Array.from(items, shownPart).filter((part) => part !== null);

/**
 * Fills in what a card its agent waits on shows next to its question, as its events are written: the
 * messages and pages the agent showed right before it. Stored with the card, so it is still there
 * when the thread has moved on. What the user writes meanwhile is never added: it is usually about
 * something else, and the agent can replace the context of an open card itself.
 */
export function make(
  sql: SqlClient.SqlClient,
  projectionStore: Pick<ProjectionStore.ProjectionStoreV2["Service"], "getTurnItem">,
) {
  const shownBefore = Effect.fnUntraced(function* (
    card: CardItem,
    batch: ReadonlyArray<OrchestrationV2DomainEvent>,
    index: number,
  ) {
    if (card.runId === null) return [];
    const rows = yield* sql<{ readonly payload_json: string }>`
      SELECT item.payload_json
      FROM orchestration_v2_projection_turn_items AS item
      WHERE item.run_id = ${card.runId}
        AND item.thread_id = ${card.threadId}
        AND item.provider_thread_id IS ${card.providerThreadId}
        AND item.type = 'dynamic_tool'
        AND (
          item.payload_json LIKE '%send_to_user%' OR item.payload_json LIKE '%sentMessage%'
          OR item.payload_json LIKE '%htmlRender%'
        )
        AND item.ordinal > COALESCE((
          SELECT MAX(said.ordinal)
          FROM orchestration_v2_projection_turn_items AS said
          WHERE said.run_id = ${card.runId}
            AND said.thread_id = ${card.threadId}
            AND (
              said.type = 'user_message'
              OR (
                said.provider_thread_id IS ${card.providerThreadId}
                AND (
                  said.type = 'user_input_request'
                  OR (
                    said.type = 'assistant_message'
                    AND TRIM(json_extract(said.payload_json, '$.text')) <> ''
                  )
                )
              )
            )
        ), -1)
      ORDER BY item.ordinal ASC, item.turn_item_id ASC
    `;
    const shown = new Map<string, ToolItem>();
    for (const row of rows) {
      const item = yield* decodeToolItem(row.payload_json);
      shown.set(item.id, item);
    }
    for (const event of batch.slice(0, index)) {
      if (event.type !== "turn-item.updated") continue;
      const item = event.payload;
      if (item.runId !== card.runId || item.providerThreadId !== card.providerThreadId) continue;
      if (item.type === "dynamic_tool") shown.set(item.id, item);
      else if (
        item.type === "user_message" ||
        (item.type === "user_input_request" && item.id !== card.id) ||
        (item.type === "assistant_message" && item.text.trim() !== "")
      ) {
        shown.clear();
      }
    }
    return shownParts(shown.values());
  });

  /** Adapters report a card from their own copy, which never has its context. */
  const complete = Effect.fnUntraced(function* (
    event: TurnItemEvent,
    batch: ReadonlyArray<OrchestrationV2DomainEvent>,
    index: number,
  ): Effect.fn.Return<OrchestrationV2DomainEvent, unknown> {
    const card = event.payload;
    if (card.type !== "user_input_request") return event;
    const stored = yield* projectionStore.getTurnItem({ threadId: card.threadId, itemId: card.id });
    const current = stored?.type === "user_input_request" ? stored : undefined;
    let context = card.context ?? current?.context;
    if (context === undefined && current === undefined && card.responseMode !== "message") {
      const shown = yield* shownBefore(card, batch, index);
      if (shown.length > 0) context = shown;
    }
    return {
      ...event,
      payload: {
        ...card,
        ...(context === undefined ? {} : { context }),
      },
    };
  });

  return { complete };
}
