const HYPHEN_SELECTOR = '[data-justify-part="hyphen"]';

/** The text on the other side of a hyphen drawn at the start or end of `node`. */
export function textAcrossHyphen(node: Text, side: "nextSibling" | "previousSibling") {
  const line = node.parentElement?.closest("[data-justify-part]") ?? node;
  const hyphen = line[side];
  if (!(hyphen as Element | null)?.matches?.(HYPHEN_SELECTOR)) return null;
  const other = hyphen![side];
  const text = other?.nodeType === 1 ? other.firstChild : other;
  return text?.nodeType === 3 ? (text as Text) : null;
}
