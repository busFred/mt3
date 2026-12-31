/// <reference lib="dom" />
// Lines 6 to 9 and 19: the chat, its tabs, groups and windows.
import type { Page } from "playwright-core";

import { AGENT_LIMIT, type Desk, type OwnerLine } from "../desk.ts";

/** Where the parts of the focused chat stand, and the messages that are really in sight. */
const chatPlaces = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector('section[data-chat-pane-focused="true"]');
    const box = (element: Element | null | undefined) => {
      if (!element) return null;
      const { top, bottom, left, right } = element.getBoundingClientRect();
      return { top, bottom, left, right };
    };
    const rows = [...(pane?.querySelectorAll("[data-timeline-row-id][data-message-role]") ?? [])];
    let scroller = rows[0]?.parentElement ?? null;
    while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    const view = box(scroller);
    const composer = box(pane?.querySelector("[data-chat-composer-form]"));
    const header = box(pane?.querySelector("header[data-chat-header]"));
    const low = Math.min(view?.bottom ?? 0, composer?.top ?? 0);
    const inSight = rows.filter((row) => {
      const { top, bottom, left, width } = row.getBoundingClientRect();
      const from = Math.max(top, header?.bottom ?? 0) + 2;
      const to = Math.min(bottom, low) - 2;
      if (to <= from) return false;
      const at = document.elementFromPoint(left + width / 2, (from + to) / 2);
      return (
        at !== null &&
        (row.contains(at) || at.contains(row)) &&
        row.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      );
    });
    return {
      width: innerWidth,
      height: innerHeight,
      header,
      composer,
      inSight: inSight.length,
      last: box(rows.at(-1)),
      fromEnd:
        scroller === null
          ? null
          : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
      low,
    };
  });

/** What is wrong with the place of the focused chat; nothing when it is as it should be. */
async function misplaced(page: Page, atEnd = true) {
  const { header, composer, inSight, last, fromEnd, low, width, height } = await chatPlaces(page);
  const wrong: Array<string> = [];
  if (
    header === null ||
    header.top < -1 ||
    header.bottom > height ||
    header.bottom - header.top < 10
  )
    wrong.push(`the title bar stands at ${Math.round(header?.top ?? -1)} px`);
  if (
    composer === null ||
    composer.bottom > height + 1 ||
    composer.top < (header?.bottom ?? 0) ||
    composer.right > width + 1 ||
    composer.left < -1
  )
    wrong.push(
      `the message box reaches from ${Math.round(composer?.top ?? -1)} to ${Math.round(composer?.bottom ?? -1)} px in a window of ${height} px`,
    );
  if (inSight === 0) wrong.push("no message is in sight");
  if (
    atEnd &&
    last !== null &&
    (fromEnd === null || fromEnd > 4 || last.bottom > low + 4 || low - last.bottom > 260)
  )
    wrong.push(
      `the last message ends at ${Math.round(last.bottom)} px, the message box begins at ${Math.round(low)} px, ${Math.round(fromEnd ?? -1)} px are below`,
    );
  return wrong;
}

async function checkChatInPlace(desk: Desk) {
  const { main } = desk;
  const expectInPlace = async (when: string, part: string, page: Page = main) => {
    let wrong: ReadonlyArray<string> = [];
    await desk.comes(async () => {
      wrong = await misplaced(page);
      return wrong.length === 0;
    }, 1_500);
    if (wrong.length > 0) await desk.problem(part, `${when}: ${wrong.join("; ")}.`, page);
  };
  await desk.fresh();
  for (const name of ["long-1", "long-3", "long-2"]) {
    await desk.open(name);
    await expectInPlace(
      `After “${desk.session(name).title}” was opened`,
      "in place after a change of tab",
    );
  }
  // Long work in a session nobody looks at, while others are read and the window changes.
  await desk.editor().click();
  await main.keyboard.type("Work for a while");
  const working = desk.tab("long-2").locator('[data-status-dot="working"]');
  const isAsked = async () =>
    (await desk.activePane().locator('[data-message-role="user"]').last().innerText()).includes(
      "Work for a while",
    );
  // Watched from before it starts: on a busy computer the work is over before the tab has changed.
  const started = working.waitFor({ timeout: AGENT_LIMIT }).catch(async (cause: unknown) => {
    // The picture then shows what became of the message.
    await desk.selectTab("long-2");
    if (!(await isAsked())) throw cause;
  });
  await main.keyboard.press("Enter");
  await desk.selectTab("long-1");
  await started;
  for (const name of ["long-3", "long-1", "long-3"]) {
    await desk.selectTab(name);
    await expectInPlace(
      `After a change to the tab “${desk.session(name).title}”`,
      "in place after a change of tab",
    );
  }
  for (const size of [desk.SMALL_WINDOW, { width: 1000, height: 640 }, desk.WINDOW]) {
    await desk.resize(size);
    await expectInPlace(
      `In a window of ${size.width} x ${size.height}`,
      "in place after a change of size",
    );
  }
  await working.waitFor({ state: "detached", timeout: AGENT_LIMIT }).catch(() => undefined);
  await desk.selectTab("long-2");
  await expectInPlace("After long work in the background", "in place after work in the background");
  const asked = desk.activePane().locator('[data-message-role="user"]').last();
  const text = await asked.innerText().catch(() => "nothing");
  if (!text.includes("Work for a while"))
    await desk.problem(
      "in place after work in the background",
      `After long work in the background the last question in the chat is “${text.slice(0, 60)}”.`,
    );
}

/** How far a message that stands in the focused chat now has moved; NaN once it is far from sight. */
async function followMessage(page: Page) {
  const place = (followed?: string | null) =>
    page.evaluate((id) => {
      const pane = document.querySelector('section[data-chat-pane-focused="true"]');
      const from = pane?.querySelector("header[data-chat-header]")?.getBoundingClientRect().bottom;
      const row = [
        ...(pane?.querySelectorAll("[data-timeline-row-id][data-message-role]") ?? []),
      ].find((element) =>
        id
          ? element.getAttribute("data-timeline-row-id") === id
          : element.getBoundingClientRect().bottom > (from ?? 0),
      );
      return {
        id: row?.getAttribute("data-timeline-row-id"),
        top: row?.getBoundingClientRect().top ?? Number.NaN,
      };
    }, followed);
  const { id, top } = await place();
  return async () => (await place(id)).top - top;
}

async function checkSmallParts(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  await desk.open("ask-long");
  const pane = desk.activePane();
  const chat = await desk.rect(pane.locator("[data-chat-composer-form]").first());
  const overChat = { x: chat.x + 200, y: 160 };
  const scrolled = await followMessage(main);
  await main.mouse.move(overChat.x, overChat.y);
  await main.mouse.wheel(0, -900);
  if (!(await desk.comes(async () => (await scrolled()) !== 0)))
    await desk.problem("the chat itself scrolls", "The wheel over the chat does not move it.");
  await desk.settle();

  const card = pane
    .locator("[data-question-card] [data-card-part] [data-slot=scroll-area-viewport]")
    .first();
  await desk.editor().click();
  await main.keyboard.insertText(
    Array.from({ length: 40 }, (_, index) => `Line ${index + 1}`).join("\n"),
  );
  await desk.settle();
  await main.mouse.move(overChat.x, overChat.y);
  await main.mouse.wheel(0, -600);
  await desk.settle();
  const editor = desk.editor();
  const parts = [
    { name: "the text of a question card", target: card },
    { name: "a long text in the message box", target: editor },
    { name: "the session list", target: main.locator("[data-sidebar-list-top]") },
    {
      name: "the projects",
      target: main.locator("[data-app-sidebar] [data-slot=scroll-area-viewport]").last(),
    },
  ];
  for (const { name, target } of parts) {
    const { x, y, width, height } = await desk.rect(target);
    await main.mouse.move(x + Math.min(width / 2, 120), y + height / 2);
    const movedNow = await followMessage(main);
    // To the end of the small part and well past it, both ways.
    for (const step of [500, 3_000, 700, 700, -500, -6_000, -700, -700]) {
      await main.mouse.wheel(0, step);
      await main.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
    }
    await desk.settle();
    const moved = await movedNow();
    if (!(Math.abs(moved) <= 0.5))
      await desk.problem(
        "the chat behind stays",
        `The wheel over ${name} moves the chat ${Number.isNaN(moved) ? "far away" : `by ${Math.round(moved)} px`}.`,
      );
  }
}

const VIEW = '[aria-label^="Columns and line width: "]';

async function checkViewOfOneTab(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const view = () => desk.activePane().locator(VIEW).first().getAttribute("aria-label");
  await desk.open("long-1");
  await desk.open("plain-1");
  const other = await view();
  await desk.selectTab("long-1");
  const before = await view();
  await desk.activePane().locator(VIEW).first().click();
  await main.getByRole("button", { name: "More columns" }).waitFor();
  await main
    .getByRole("group", { name: "What this changes" })
    .getByRole("button", { name: desk.brokenValue() ?? "Only this tab" })
    .click();
  await main.getByRole("button", { name: "More columns" }).click();
  await main
    .getByRole("button", { name: "Narrower lines" })
    .click({ timeout: 1_000 })
    .catch(() => undefined);
  await main.keyboard.press("Escape");
  await desk.settle();
  const changed = await view();
  if (changed === before)
    await desk.problem("the setting works", `The view stays “${changed}” after a change.`);
  await desk.selectTab("plain-1");
  if ((await view()) !== other)
    await desk.problem(
      "other tabs stay",
      `The other open tab goes from “${other}” to “${await view()}”.`,
    );
  await desk.open("pin-2");
  if ((await view()) !== other)
    await desk.problem(
      "other tabs stay",
      `A tab opened later has “${await view()}”, not “${other}”.`,
    );
  await desk.selectTab("long-1");
  if ((await view()) !== changed)
    await desk.problem(
      "the tab keeps its own",
      `The tab goes back from “${changed}” to “${await view()}”.`,
    );
}

async function checkReachableGroups(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const names = ["long-1", "plain-1", "ask-1", "pin-2"];
  for (const name of names) await desk.open(name);
  // As many groups as this width takes; the other sessions stay tabs of the first group.
  for (const name of names.slice(1)) {
    await desk.tab(name).click({ button: "right" });
    const aside = main.getByRole("menuitem", { name: "Open to the side" });
    await aside.waitFor();
    if (await aside.isDisabled()) await main.keyboard.press("Escape");
    else await aside.click();
    await desk.settle();
  }
  const groups = main.locator("section[data-chat-pane]");
  if ((await groups.count()) < 2) {
    await desk.problem("side by side", "“Open to the side” puts no chat beside another one.");
    return;
  }
  for (const size of [{ width: 1000, height: 640 }, desk.SMALL_WINDOW]) {
    await desk.resize(size);
    for (const name of names) {
      const { title } = desk.session(name);
      /** A point of the tab that a mouse can hit; the wheel over the tabs brings the others there. */
      const spot = () =>
        main.evaluate((expected) => {
          // Tabs of another group are drawn by the group in front in a narrow window.
          const bar = document.querySelector("header[data-chat-pane-title-bar]");
          for (const element of bar?.querySelectorAll("span, button") ?? []) {
            if (element.children.length > 0 || element.textContent !== expected) continue;
            const { left, right, y, height } = element.getBoundingClientRect();
            for (let x = left + 2; x < right; x += 6) {
              const at = document.elementFromPoint(x, y + height / 2);
              if (
                at !== null &&
                (element.contains(at) || at.contains(element)) &&
                bar?.contains(at) &&
                at !== bar
              )
                return { x, y: y + height / 2 };
            }
          }
          return null;
        }, title);
      let point = await spot();
      if (point === null) {
        await main.mouse.move(150, 20);
        for (const step of [-2_000, ...Array.from({ length: 8 }, () => 150)]) {
          await main.mouse.wheel(0, step);
          await desk.settle();
          point = await spot();
          if (point !== null) break;
        }
      }
      const reach = async () => {
        if (point !== null) return main.mouse.click(point.x, point.y);
        await main.locator('[aria-label="All tabs and layout"]').first().click({ timeout: 2_000 });
        await main
          .getByRole("menuitem", { name: title })
          .or(main.getByRole("menuitemradio", { name: title }))
          .or(main.getByRole("option", { name: title }))
          .first()
          .click({ timeout: 2_000 });
      };
      const failed = await reach().then(
        () => null,
        async () => (await main.getByRole("menuitemradio").allInnerTexts()).join(", "),
      );
      if (failed !== null) {
        await desk.problem(
          "each can be reached",
          `${size.width} x ${size.height}: “${title}” has no tab in sight, and the list of all tabs has only: ${failed}.`,
        );
        await main.keyboard.press("Escape");
        continue;
      }
      await desk.settle();
      const seen = await main.evaluate((expected) => {
        const pane = document.querySelector('section[data-chat-pane-focused="true"]');
        const header = pane?.querySelector("header[data-chat-header]");
        if (!pane || !header) return "nothing is shown";
        const { left, right, width } = pane.getBoundingClientRect();
        const text = header.textContent ?? "";
        if (!text.includes(expected)) return `“${text.slice(0, 40)}” is shown`;
        return left < -1 || right > innerWidth + 1 || width < 240
          ? `it stands from ${Math.round(left)} to ${Math.round(right)} px`
          : null;
      }, title);
      if (seen !== null)
        await desk.problem(
          "each can be reached",
          `${size.width} x ${size.height}: after a click on “${title}” ${seen}.`,
        );
    }
  }
}

async function checkWorkspaceWindow(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  await desk.open("plain-3");
  const own = await desk.workspaceWindow("paper-week");
  await desk.open("ask-2", own);
  await desk.open("done-1", own);
  const titlesIn = (page: Page) =>
    page
      .locator("[data-chat-pane-tab]")
      .evaluateAll((all) => all.map((tab) => tab.textContent ?? ""));
  const chosen = (page: Page) =>
    page.locator('[data-chat-pane-tab] [role="tab"][aria-selected="true"]').allInnerTexts();
  // The app prepares these two before anyone opens them, sooner or later as the computer has time.
  const windows = () =>
    desk.app.pages().filter((page) => !/#\/(?:tray|settings)-window/.test(page.url())).length;
  const before = {
    tabs: await titlesIn(main),
    chosen: await chosen(main),
    windows: windows(),
  };
  for (const name of ["ask-2", "done-1", "ask-2"]) {
    const { title } = desk.session(name);
    await desk.tab(name, own).getByRole("tab").click();
    const shown = await desk.comes(async () => {
      const now = await chosen(own);
      return now.some((text) => text.includes(title));
    }, 2_500);
    if (!shown)
      await desk.problem(
        "stays in its window",
        `A click on the tab “${title}” does not show it there.`,
        own,
      );
    await desk.settle(own);
    const after = {
      tabs: await titlesIn(main),
      chosen: await chosen(main),
      windows: windows(),
    };
    if (JSON.stringify(after) !== JSON.stringify(before))
      await desk.problem(
        "stays in its window",
        `A click on “${title}” in the window of a workspace changes the main window: ${after.tabs.length} tabs, “${after.chosen.join(", ")}” in front, before ${before.tabs.length}, “${before.chosen.join(", ")}”.`,
      );
    const header = await own.locator("header[data-chat-header]").first().innerText();
    if (!header.includes(title))
      await desk.problem(
        "stays in its window",
        `The window of the workspace shows “${header}”, not “${title}”.`,
        own,
      );
  }
  await own.close();
}

export const CHAT_LINES: ReadonlyArray<OwnerLine> = [
  {
    number: 6,
    says: "A chat is never empty or out of place: after switching tabs, after long work in the background, after a change of size.",
    group: "chat",
    check: checkChatInPlace,
    breaks: [
      {
        how: "A script leaves the chat 400 px above its end after each change of tab.",
        part: "in place after a change of tab",
        script: `document.addEventListener("click", (event) => { if (event.target.closest?.("[role=tab]")) setInterval(() => { const row = document.querySelector("section[data-chat-pane-focused='true'] [data-timeline-row-id]"); let up = row?.parentElement; while (up && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement; if (up) up.scrollTop = up.scrollHeight - up.clientHeight - 400; }, 30); }, true)`,
      },
      {
        how: "A style moves the message box 300 px down in a small window.",
        part: "in place after a change of size",
        css: "@media (max-width: 800px) { [data-chat-composer-form] { transform: translateY(300px) !important; } }",
      },
    ],
  },
  {
    number: 7,
    says: "Scrolling in a small part (details, card, list) never moves the chat behind it.",
    group: "chat",
    check: checkSmallParts,
    breaks: [
      {
        how: "A script passes the wheel over the question card on to the chat.",
        part: "the chat behind stays",
        script: `addEventListener("wheel", (event) => { if (!event.target.closest?.("[data-question-card]")) return; let up = document.querySelector("section[data-chat-pane-focused='true'] [data-timeline-row-id]")?.parentElement; while (up && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement; if (up) up.scrollTop += event.deltaY / 20; }, true)`,
      },
    ],
  },
  {
    number: 8,
    says: "The view setting of one tab (columns, line width) changes no other tab.",
    group: "chat",
    check: checkViewOfOneTab,
    breaks: [
      {
        how: "The check chooses “Every chat” instead of “Only this tab”.",
        part: "other tabs stay",
        value: "Every chat",
      },
    ],
  },
  {
    number: 9,
    says: "Tabs side by side can all be reached in a small or narrow window.",
    group: "windows",
    check: checkReachableGroups,
    breaks: [
      {
        how: "A style makes the tabs and the list of all tabs deaf in a narrow window.",
        part: "each can be reached",
        css: "@media (max-width: 800px) { header[data-chat-pane-title-bar] * { pointer-events: none !important; } }",
      },
    ],
  },
  {
    number: 19,
    says: "A click on a tab in the window of a workspace stays in that window.",
    group: "windows",
    check: checkWorkspaceWindow,
    breaks: [
      {
        how: "A script answers a click in another window with a click on a session in the main window.",
        part: "stays in its window",
        script: `if (location.href === "about:blank") document.addEventListener("click", (event) => { if (event.target.closest?.("[role=tab]")) opener.document.querySelector('[data-sidebar-row$="owner-lines-pin-2"]').click(); }, true)`,
      },
    ],
  },
];
