import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { chatMarkdownClipboardPayload } from "@t3tools/shared/markdownClipboard";
import { expect, it, vi } from "vite-plus/test";

import { __setClientSettingsForTests } from "~/hooks/useSettings";
import "~/index.css";
import { render, type Screen } from "../../../../test/render";
import {
  captureAssistantTextSelection,
  resolveAssistantCitationRange,
} from "../../../lib/assistantTextSelection";
import { readAloudController } from "../../../speech/readAloud";
import { hoverReadAloudWord, readAloudHighlightRoot } from "../../../speech/readAloudHighlight";
import ChatMarkdown from "../../ChatMarkdown";
import { collectFindRuns } from "../threadFindHighlights";
import { JustifiedText } from "./JustifiedText";
import { readDivideWord } from "./wordDivision";

const WORDS =
  "The reconnection problem is considered fixed. When the laptop woke up, the client kept its old subscription and waited for events that the server had already stopped sending, so the conversation looked frozen until somebody reloaded the window.";
const ANSWER = `${WORDS}

It **now notices the interruption immediately**, asks \`resumeFrom()\` for everything after the last sequence number, and is described in [the notes about connections between machines](https://example.com/notes) and in \`src/connectionManager.ts\`, which has considerably more *background information about reconnecting* than this.

- **Waking up:** the subscription is considered interrupted after fifteen seconds without a heartbeat, notwithstanding an apparently healthy socket.
  - A nested entry that is comfortably longer than the column, so that it also needs several lines to be shown.
- [ ] Compatibility: older servers ignore the additional parameter and answer with a complete snapshot, as before.

1. ${WORDS}

> [!NOTE]
> ${WORDS}

## A heading that is certainly longer than the narrow column of this test

| Name | Meaning |
| --- | --- |
| one | ${WORDS} |
`;

function answer(text: string, props: Partial<Parameters<typeof ChatMarkdown>[0]> = {}) {
  return (
    <div style={{ width: 380 }} data-assistant-citation-source>
      <ChatMarkdown cwd="/tmp/project" text={text} justified {...props} />
    </div>
  );
}

const rootOf = (screen: Screen) => screen.container.querySelector<HTMLElement>(".chat-markdown")!;
const justified = (screen: Screen) => [
  ...rootOf(screen).querySelectorAll<HTMLElement>("[data-justified]"),
];
const waitUntilFitted = (screen: Screen, count = 1) =>
  vi.waitFor(() => expect(justified(screen).length).toBeGreaterThanOrEqual(count));

/** Without the ids of the hints, which are new in each copy. */
/** Without what differs between two looks: ids, and a link's icon, which comes from the web. */
const comparable = (html: string) =>
  html
    .replaceAll(/base-ui-_r_\w+_/g, "id")
    .replaceAll(/(me-\[0\.2em\]" aria-hidden="true">)(?:<svg.*?<\/svg>|<img[^>]*>)/g, "$1");

function textPoint(root: Element, offset: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walker.nextNode() as Text; ; node = walker.nextNode() as Text) {
    if (left <= node.length) return [node, left];
    left -= node.length;
  }
}

/** The text at the end of each line but the last. */
function lineEnds(block: HTMLElement): string[] {
  return [...block.querySelectorAll('wbr[data-justify-part], [data-justify-part="hyphen"]')].map(
    (mark) => {
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEndBefore(mark);
      return range.toString();
    },
  );
}

it("copies, quotes and finds the same as plain text", async () => {
  await using plain = await render(answer(ANSWER, { justified: false }));
  expect(readDivideWord()).toBeNull();
  await using screen = await render(answer(ANSWER));
  await waitUntilFitted(screen, 7);
  const [before, after] = [rootOf(plain), rootOf(screen)];
  expect(after.textContent).toBe(before.textContent);
  expect(collectFindRuns(after).map((run) => run.text)).toEqual(
    collectFindRuns(before).map((run) => run.text),
  );
  expect(before.querySelector("[data-justify], [data-justify-text]")).toBeNull();
  expect(after.querySelectorAll("table [data-justify], h2 [data-justify-text]")).toHaveLength(0);

  const selection = getSelection()!;
  const copied = (root: HTMLElement, from: number, to: number) => {
    selection.setBaseAndExtent(...textPoint(root, from), ...textPoint(root, to));
    const quote = captureAssistantTextSelection(document.body, selection)?.selector;
    return { payload: copiedPayload(), text: selection.toString(), quote };
  };
  const copiedPayload = () => {
    const { html, ...rest } = chatMarkdownClipboardPayload(selection)!;
    return { ...rest, html: comparable(html) };
  };
  const { length } = before.textContent;
  for (let from = 3; from < length - 60; from += 97) {
    for (const size of [9, 55, 400]) {
      const to = Math.min(length, from + size);
      const expected = copied(before, from, to);
      expect(copied(after, from, to)).toEqual(expected);
      if (!expected.quote) continue;
      const found = [before, after].map((root) =>
        String(resolveAssistantCitationRange(root, expected.quote!)),
      );
      expect(found[1]).toBe(found[0]);
    }
  }
  selection.selectAllChildren(before);
  const whole = copiedPayload();
  selection.selectAllChildren(after);
  expect(copiedPayload()).toEqual(whole);
});

it("fills its lines without wide gaps and goes back to plain text", async () => {
  await using plain = await render(answer(ANSWER, { justified: false }));
  await using screen = await render(answer(ANSWER));
  await waitUntilFitted(screen, 7);
  const range = document.createRange();
  for (const block of justified(screen)) {
    const { right } = block.getBoundingClientRect();
    range.selectNodeContents(block);
    expect(range.getBoundingClientRect().right).toBeLessThanOrEqual(right + 1);
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text) {
      const font = getComputedStyle(node.parentElement!);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = `${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
      const normal = context.measureText(" ").width;
      for (const { index } of node.data.matchAll(/ /g)) {
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        expect(range.getBoundingClientRect().width).toBeLessThanOrEqual(2 * normal + 0.1);
      }
    }
  }
  await screen.rerender(answer(ANSWER, { justified: false }));
  expect(comparable(rootOf(screen).innerHTML)).toBe(comparable(rootOf(plain).innerHTML));
});

it("sets all text to read in even lines, unless the setting is off", async () => {
  const short = "Release it";
  const texts = (id: string) => (
    <div key={id} style={{ width: 380 }}>
      <ChatMarkdown cwd={undefined} text={WORDS} />
      <ChatMarkdown cwd={undefined} text={WORDS} inline />
      <JustifiedText text={WORDS} />
      <JustifiedText text={short} />
    </div>
  );
  const fitted = (screen: Screen) =>
    [...screen.container.querySelectorAll("[data-justified]")].map((block) => block.textContent);
  try {
    await using screen = await render(texts("on"));
    await vi.waitFor(() => expect(fitted(screen)).toEqual([WORDS, WORDS]));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, justifiedText: false });
    await screen.rerender(texts("off"));
    await vi.waitFor(() => expect(fitted(screen)).toEqual([]));
    expect(screen.container.textContent).toBe(WORDS + WORDS + WORDS + short);
  } finally {
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  }
});

it("keeps shown lines and a selection in them while text arrives", async () => {
  const words = `${WORDS} It now ${WORDS}`.split(" ");
  const part = (count: number) =>
    answer(`${WORDS}\n\n${words.slice(0, count).join(" ")}`, {
      isStreaming: true,
      streamingId: "reply",
    });
  await using screen = await render(part(20));
  await waitUntilFitted(screen, 2);
  getSelection()!.setBaseAndExtent(
    ...textPoint(rootOf(screen), 20),
    ...textPoint(rootOf(screen), 90),
  );
  const selected = getSelection()!.toString();
  let ends = lineEnds(justified(screen)[1]!);
  for (let count = 21; count <= words.length; count += 3) {
    await screen.rerender(part(count));
    const next = lineEnds(justified(screen)[1]!);
    expect(next.slice(0, ends.length)).toEqual(ends);
    ends = next;
  }
  expect(ends.length).toBeGreaterThan(5);
  expect(getSelection()!.toString()).toBe(selected);
});

it("keeps a selection while the width changes and is fitted again", async () => {
  await using screen = await render(answer(WORDS));
  await waitUntilFitted(screen);
  getSelection()!.setBaseAndExtent(
    ...textPoint(rootOf(screen), 20),
    ...textPoint(rootOf(screen), 90),
  );
  const selected = getSelection()!.toString();
  const ends = lineEnds(justified(screen)[0]!);
  rootOf(screen).parentElement!.style.width = "320px";
  await vi.waitFor(() => expect(justified(screen)).toHaveLength(0));
  expect(getSelection()!.toString()).toBe(selected);
  await waitUntilFitted(screen);
  expect(lineEnds(justified(screen)[0]!)).not.toEqual(ends);
  expect(getSelection()!.toString()).toBe(selected);
});

it("lets React change links and code inside a fitted paragraph", async () => {
  const text = (label: string, code: string) =>
    `The change is described in considerable detail in [${label}](https://example.com/notes) and in \`${code}\`, which takes the last acknowledged number and returns **the missing events** or a complete snapshot.`;
  await using screen = await render(answer(text("the notes", "resume")));
  await waitUntilFitted(screen);
  for (const [label, code] of [
    ["the considerably longer notes about connections", "src/notes.ts"],
    ["notes", "resume from there"],
    ["**bold** notes", "src/notes.ts"],
  ] as const) {
    const next = text(label, code);
    await screen.rerender(answer(next));
    await using fresh = await render(answer(next, { justified: false }));
    expect(rootOf(screen).textContent).toBe(rootOf(fresh).textContent);
    expect(justified(screen)).toHaveLength(1);
  }
  await screen.rerender(answer("Gone."));
  expect(rootOf(screen).textContent).toBe("Gone.");
});

it("points Read Aloud at a whole word from either side of its hyphen", async () => {
  using _spy = vi.spyOn(readAloudController, "isReading").mockReturnValue(true);
  await using screen = await render(
    <div ref={readAloudHighlightRoot("reply")}>{answer(ANSWER, { speechOffsets: true })}</div>,
  );
  await waitUntilFitted(screen, 7);
  // A link keeps its own click, and which words end a line depends on the fonts here.
  const hyphens = rootOf(screen).querySelectorAll(
    '[data-justify-part="hyphen"]:not(a [data-justify-part])',
  );
  expect(hyphens.length).toBeGreaterThan(0);
  const pointed = (node: Node, offset: number) => {
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    const { left, top, width, height } = range.getBoundingClientRect();
    const [clientX, clientY] = [left + width / 2, top + height / 2];
    const target = document.elementFromPoint(clientX, clientY)!;
    hoverReadAloudWord("reply", { target, clientX, clientY } as unknown as MouseEvent);
    return [...CSS.highlights.get("t3-read-aloud-hover")!].map(String);
  };
  for (const hyphen of hyphens) {
    const [before, after] = [hyphen.previousSibling!, hyphen.nextSibling!];
    const text = before.firstChild ?? before;
    const start = /[^ ]+$/.exec(before.textContent!)![0];
    const end = /^[^ ]+/.exec(after.textContent!)![0];
    expect(pointed(text, text.textContent!.length - 1)).toEqual([start + end]);
    expect(pointed(after.firstChild ?? after, 0)).toEqual([start + end]);
  }
});

it("keeps the lines of a paragraph with formulas as high as the others", async () => {
  const text = `A stop has a price $\\lambda_n$ and a place $x_0$ on the hidden map $F$, a grid $\\mathcal{G}$ of cells. Then the sensor gives a reading $y$. ${WORDS}`;
  await using screen = await render(answer(text));
  await waitUntilFitted(screen);
  const block = justified(screen)[0]!;
  const lineHeight = Number.parseFloat(getComputedStyle(block).lineHeight);
  const lines = block.getBoundingClientRect().height / lineHeight;
  expect(lines).toBeGreaterThan(4);
  expect(lines).toBeCloseTo(Math.round(lines), 1);
  // The comma after a formula stands at it, not a space away.
  const formula = block.querySelector('[aria-label="F"]')!;
  const next = formula.closest("[data-markdown-math]")!.nextSibling!;
  const comma = document.createRange();
  const mark = next.nodeType === 3 ? next : textPoint(next as Element, 0)[0];
  comma.setStart(mark, 0);
  comma.setEnd(mark, 1);
  expect(comma.toString()).toBe(",");
  const gap = comma.getBoundingClientRect().left - formula.getBoundingClientRect().right;
  expect(Math.abs(gap)).toBeLessThan(1);
});

it("keeps its lines when the column changes by less than can be seen", async () => {
  await using screen = await render(answer(WORDS));
  await waitUntilFitted(screen);
  const [block] = justified(screen);
  const column = screen.container.querySelector<HTMLElement>("[data-assistant-citation-source]")!;
  const changed = vi.fn();
  const changes = new MutationObserver(changed);
  changes.observe(block!, { attributes: true, childList: true });
  // Told of a new width after the page's own observer, which is older.
  let told = 0;
  const sizes = new ResizeObserver(([entry]) => (told = entry!.contentRect.width));
  sizes.observe(column);
  await vi.waitFor(() => expect(told).toBe(380));
  // As in a question card, where a flexible option is as wide as its own text makes it.
  column.style.width = "380.0625px";
  await vi.waitFor(() => expect(told).toBeGreaterThan(380));
  expect(changed).not.toHaveBeenCalled();
  column.style.width = "340px";
  await vi.waitFor(() => expect(told).toBe(340));
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  changes.disconnect();
  sizes.disconnect();
});

it("lets a formula scroll that is wider than the column", async () => {
  const long = Array.from({ length: 24 }, (_, index) => `x_{${index}}`).join(" + ");
  await using screen = await render(answer(`The sum is $${long}$ in all.`));
  const box = rootOf(screen).querySelector<HTMLElement>("[data-markdown-math]")!;
  expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
  expect(rootOf(screen).scrollWidth).toBe(rootOf(screen).clientWidth);
});
