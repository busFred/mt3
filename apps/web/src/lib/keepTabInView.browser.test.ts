import { expect, it } from "vite-plus/test";

import { keepTabInView, scrollToTab } from "./keepTabInView";
import { observeResize } from "./observeResize";

function makeStrip() {
  const strip = document.body.appendChild(document.createElement("div"));
  strip.dataset.chatPaneTabs = "";
  strip.style.cssText = "display: flex; width: 200px; overflow-x: auto";
  strip.innerHTML = `<div role="tablist" style="display: flex; flex-shrink: 0">${'<div style="width: 90px">Tab</div>'.repeat(4)}</div>`;
  const list = strip.querySelector<HTMLElement>("[role=tablist]")!;
  const [first, second, , open] = list.querySelectorAll<HTMLElement>("div");
  const stop = keepTabInView(open!);
  return {
    strip,
    list,
    first: first!,
    second: second!,
    hiddenPart: () =>
      Math.round(open!.getBoundingClientRect().right - strip.getBoundingClientRect().right),
    [Symbol.dispose]: () => (stop?.(), strip.remove()),
  };
}

it("keeps the open tab in sight while the tabs before it grow, until it is scrolled away", async () => {
  using tabs = makeStrip();
  await expect.poll(tabs.hiddenPart).toBe(0);
  tabs.first.style.width = "160px";
  expect(tabs.hiddenPart()).toBe(70);
  await expect.poll(tabs.hiddenPart).toBe(0);

  const scrolled = new Promise((resolve) =>
    tabs.strip.addEventListener("scroll", resolve, { once: true }),
  );
  tabs.strip.scrollLeft = 0;
  await scrolled;
  tabs.second.style.width = "160px";
  const { promise: resized, resolve } = Promise.withResolvers<void>();
  const stop = observeResize(tabs.list, () => {
    if (tabs.list.offsetWidth === 500) resolve();
  });
  await resized;
  stop();
  expect(tabs.strip.scrollLeft).toBe(0);
});

it("finds the place of an open tab that sticks to the end of its strip", async () => {
  using tabs = makeStrip();
  const [, , , open] = tabs.list.querySelectorAll<HTMLElement>("div");
  open!.style.cssText += "; position: sticky; inset-inline-end: 0";
  tabs.strip.scrollLeft = 0;
  await expect.poll(tabs.hiddenPart).toBe(0);
  scrollToTab(open!);
  expect(tabs.strip.scrollLeft).toBe(160);
});
