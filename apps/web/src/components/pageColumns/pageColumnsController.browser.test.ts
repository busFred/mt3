import { expect, it } from "vite-plus/test";

import { createPageColumns } from "./pageColumnsController";

const WIDTH = 200;
const STRIDE = 240;

function makePage() {
  const scroller = document.createElement("div");
  scroller.style.cssText = `position:relative;overflow:auto;height:300px;width:${STRIDE * 2}px`;
  const content = document.createElement("div");
  content.style.position = "relative";
  const flow = document.createElement("div");
  flow.style.width = `${WIDTH}px`;
  for (let index = 0; index < 20; index += 1) {
    const block = document.createElement("p");
    block.id = `block-${index}`;
    block.style.cssText = "margin:0 0 10px;font:16px/20px monospace";
    block.textContent = `${index} the wind turned from west to north `.repeat(4);
    flow.append(block);
  }
  content.append(flow);
  scroller.append(content);
  document.body.append(scroller);
  return { scroller, content, flow, [Symbol.dispose]: () => scroller.remove() };
}

it("keeps one text for a reader, whatever copies its columns need", () => {
  using page = makePage();
  const { scroller, content, flow } = page;
  const before = flow.innerHTML;
  const columns = createPageColumns();
  const detach = columns.attach({
    scroller,
    content,
    flows: () => [flow],
    keepsPlace: true,
    onLaid: () => {},
  });
  columns.setGeometry({ count: 2, width: WIDTH, stride: STRIDE });
  let copied = 0;
  for (let top = 0; top <= scroller.scrollHeight - scroller.clientHeight; top += 7) {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
    const ids = [...document.querySelectorAll("[id^=block-]")].map(({ id }) => id);
    expect(ids).toHaveLength(20);
    for (const copy of content.querySelectorAll("p:not([id])")) {
      copied += 1;
      expect(copy.closest("[inert][aria-hidden=true]")).not.toBeNull();
    }
  }
  expect(copied).toBeGreaterThan(0);

  const target = flow.children[12]!;
  columns.scrollToElement(target);
  const box = target.getBoundingClientRect();
  const pane = scroller.getBoundingClientRect();
  expect([box.left - pane.left, Math.round(box.top - pane.top)]).toEqual([0, 0]);

  columns.setGeometry(null);
  expect(target.getBoundingClientRect().top - pane.top).toBeCloseTo(0, 0);
  detach();
  for (const block of flow.children)
    expect([block.getAttribute("style")?.includes("translate"), block.clientWidth]).toEqual([
      false,
      WIDTH,
    ]);
  expect(content.children).toHaveLength(1);
  expect(flow.textContent).toBe(
    new DOMParser().parseFromString(before, "text/html").body.textContent,
  );
});
