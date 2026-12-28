import { parse, postprocess, preprocess } from "micromark";
import { decodeString } from "micromark-util-decode-string";

export interface InlineMarkdownLink {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly destination: string;
}

/** The `[label](destination)` links in one line of Markdown, as source offsets. */
export function inlineMarkdownLinks(text: string): InlineMarkdownLink[] {
  if (!text.includes("](")) return [];
  const links: InlineMarkdownLink[] = [];
  const events = postprocess(
    parse()
      .text()
      .write(preprocess()(text, undefined, true)),
  );
  let images = 0;
  let label = "";
  let destination = "";
  for (const [step, token] of events) {
    if (token.type === "image") images += step === "enter" ? 1 : -1;
    if (images > 0 || step === "enter") continue;
    const start = token.start.offset;
    const end = token.end.offset;
    if (token.type === "labelText") label = decodeString(text.slice(start, end)).trim();
    else if (token.type === "resourceDestinationString") {
      destination = decodeString(text.slice(start, end));
    } else if (token.type === "link") {
      if (label && destination) links.push({ start, end, label, destination });
      label = "";
      destination = "";
    }
  }
  return links;
}
