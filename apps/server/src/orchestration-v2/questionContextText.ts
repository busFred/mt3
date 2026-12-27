import type {
  OrchestrationV2QuestionContextPart,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";

const IMAGE = /!\[([^\]]*)\]\((?:<[^>]*>|[^)\s]*)(?:\s+"[^"]*")?\)/g;
const WEB_IMAGE = /^!\[[^\]]*\]\(<?https?:/i;
const FENCED = /^(\s*(?:```|~~~))[\s\S]*?^\1[^\n]*$/gm;

function withoutMachinePictures(markdown: string): string {
  const named = (text: string) =>
    text.replace(IMAGE, (image, title: string) =>
      WEB_IMAGE.test(image)
        ? image
        : `*Picture${title.trim() === "" ? "" : `: ${title.trim()}`} (shown on the computer)*`,
    );
  let end = 0;
  let out = "";
  for (const fence of markdown.matchAll(FENCED)) {
    out += named(markdown.slice(end, fence.index)) + fence[0];
    end = fence.index + fence[0].length;
  }
  return out + named(markdown.slice(end));
}

const contextText = (parts: ReadonlyArray<OrchestrationV2QuestionContextPart> | undefined) =>
  (parts ?? []).map((part) =>
    part.type === "markdown"
      ? withoutMachinePictures(part.markdown).trim()
      : `*Page: ${part.title} (shown on the computer)*`,
  );

// The snapshot's lists share one object per item, and the bounded snapshot compares by identity.
const converted = new WeakMap<OrchestrationV2TurnItem, OrchestrationV2TurnItem>();

function itemWithContextInQuestion(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  const known = converted.get(item);
  if (known !== undefined) return known;
  const next = convertItem(item);
  if (next !== item) converted.set(item, next);
  return next;
}

function convertItem(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  if (item.type !== "user_input_request") return item;
  if (!item.context && !item.questions.some((question) => question.context)) return item;
  const { context, ...card } = item;
  return {
    ...card,
    questions: item.questions.map(({ context: own, ...question }, index) => {
      const text = [...(index === 0 ? contextText(context) : []), ...contextText(own)]
        .filter((part) => part !== "")
        .join("\n\n");
      return text === ""
        ? question
        : { ...question, question: `${text}\n\n---\n\n${question.question}` };
    }),
  };
}

/**
 * The phone apps come from upstream and draw a card's question as Markdown, but know no `context`.
 * They get it as part of the question. It is only for them: other clients draw it next to the card.
 */
export function projectionWithContextInQuestions(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection {
  return {
    ...projection,
    turnItems: projection.turnItems.map(itemWithContextInQuestion),
    visibleTurnItems: projection.visibleTurnItems.map((row) => ({
      ...row,
      item: itemWithContextInQuestion(row.item),
    })),
  };
}

export function streamItemWithContextInQuestions(
  item: OrchestrationV2ThreadStreamItem,
): OrchestrationV2ThreadStreamItem {
  if (item.kind === "snapshot")
    return { ...item, projection: projectionWithContextInQuestions(item.projection) };
  if (item.kind !== "event" || item.event.type !== "turn-item.updated") return item;
  const payload = itemWithContextInQuestion(item.event.payload);
  return payload === item.event.payload ? item : { ...item, event: { ...item.event, payload } };
}

/** The phone apps read a thread's first snapshot over HTTP, where only this names them. */
export const isPhoneAppUserAgent = (userAgent: string | undefined) =>
  userAgent !== undefined && /\b(?:okhttp|CFNetwork)\//i.test(userAgent);
