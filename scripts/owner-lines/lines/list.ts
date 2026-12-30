/// <reference lib="dom" />
// Lines 1 to 5: the session list.
import type { Page } from "playwright-core";

import {
  type Color,
  contrast,
  type Desk,
  distance,
  hex,
  type OwnerLine,
  strength,
} from "../desk.ts";

const TALL_WINDOW = { width: 1480, height: 1400 };
const PROJECTS_IN_USE = ["online-store", "weather-station", "robot-arm"];

/** Where each fixed part and the first projects stand. */
const places = (page: Page) =>
  page.evaluate(() => {
    const sidebar = document.querySelector("[data-app-sidebar]");
    const top = sidebar?.querySelector("[data-sidebar-list-top]") ?? null;
    const lists = [...(sidebar?.querySelectorAll("[data-slot=scroll-area-viewport]") ?? [])];
    const projects = lists.at(-1);
    const rows = [...(sidebar?.querySelectorAll("[data-sidebar-row]") ?? [])];
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const inProjects = (element: Element) => projects?.contains(element) === true;
    return {
      top: top === null ? null : box(top.closest("[data-slot=scroll-area-viewport]") ?? top),
      projects: projects === undefined ? null : box(projects),
      fixed: rows
        .filter((element) => !inProjects(element))
        .map((element) => ({
          name: element.getAttribute("data-sidebar-row") ?? "",
          ...box(element),
        })),
      moving: rows.filter(inProjects).map((element) => ({
        name: element.getAttribute("data-sidebar-row") ?? "",
        ...box(element),
      })),
      headings: [...(sidebar?.querySelectorAll("[data-sidebar-list-sticky]") ?? [])].map(
        (element) => ({
          name: (element.textContent ?? "").slice(0, 20),
          ...box(element),
        }),
      ),
    };
  });

const moved = (
  before: ReadonlyArray<{ readonly name: string; readonly y: number }>,
  after: ReadonlyArray<{ readonly name: string; readonly y: number }>,
) =>
  before.flatMap(({ name, y }) => {
    const now = after.find((each) => each.name === name);
    return now === undefined || Math.abs(now.y - y) > 0.5
      ? [`${name.split(":").at(-1)} by ${now === undefined ? "all" : Math.round(now.y - y)} px`]
      : [];
  });

async function checkFixedParts(desk: Desk) {
  const { main } = desk;
  const scrollProjects = async (page: Page, where: string) => {
    const before = await places(page);
    if (before.projects === null || before.projects.height < 60) {
      await desk.problem(
        "projects scroll",
        `${where}: the projects have no room of their own.`,
        page,
      );
      return;
    }
    const { x, y, width, height } = before.projects;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.wheel(0, 400);
    const scrolls = await desk.comes(
      async () => moved(before.moving, (await places(page)).moving).length > 0,
      2_000,
    );
    await desk.settle(page);
    if (!scrolls)
      await desk.problem(
        "projects scroll",
        `${where}: the wheel over the projects moves nothing.`,
        page,
      );
    const shifted = moved(
      [...before.fixed, ...before.headings],
      [...(await places(page)).fixed, ...(await places(page)).headings],
    );
    if (shifted.length > 0)
      await desk.problem(
        "stays",
        `${where}: the wheel over the projects moves ${shifted.slice(0, 4).join(", ")}.`,
        page,
      );
    await page.mouse.wheel(0, -4_000);
    await desk.settle(page);
  };

  await desk.fresh();
  for (const name of PROJECTS_IN_USE) await desk.openProject(name);
  const waiting = desk.seeded.sessions.filter(({ asks }) => asks).map(({ name }) => desk.key(name));
  const pinned = desk.seeded.sessions
    .filter(({ pinned: isPinned, asks }) => isPinned && !asks)
    .map(({ name }) => desk.key(name));
  await scrollProjects(main, "1480 x 920");

  // In a window with room for them, all of them are in sight and nothing moves them.
  await desk.resize(TALL_WINDOW);
  const tall = await places(main);
  const limit = tall.projects?.y ?? 0;
  const hidden = [...waiting, ...pinned].filter((name) => {
    const row = tall.fixed.find((each) => each.name === name);
    return row === undefined || row.y < 0 || row.y + row.height > limit + 0.5;
  });
  if (hidden.length > 0)
    await desk.problem(
      "all in sight",
      `1480 x 1400: ${hidden.length} of ${waiting.length + pinned.length} waiting and pinned sessions are not fully in sight above the projects.`,
    );
  if (tall.top !== null) {
    await main.mouse.move(tall.top.x + 60, tall.top.y + tall.top.height / 2);
    await main.mouse.wheel(0, 400);
    await desk.settle();
    const shifted = moved(tall.fixed, (await places(main)).fixed);
    if (shifted.length > 0)
      await desk.problem(
        "stays",
        `1480 x 1400: the wheel over them moves ${shifted.slice(0, 4).join(", ")}.`,
      );
  }
  await scrollProjects(main, "1480 x 1400");

  await desk.resize(desk.WINDOW);
  const workspace = await desk.workspaceWindow("paper-week");
  await desk.openProject("weather-station", true, workspace);
  await desk.resize({ width: 1080, height: 560 }, workspace);
  await scrollProjects(workspace, "window of a workspace");
  await workspace.close();
}

/** The text of a row's title: where it begins on the screen. */
const titleStart = (page: Page, row: string) =>
  page.evaluate((name) => {
    const element = [...document.querySelectorAll("[data-app-sidebar] [data-sidebar-row]")].find(
      (each) => each.getAttribute("data-sidebar-row") === name,
    );
    if (element === undefined) return null;
    const title = [...element.querySelectorAll('[dir="ltr"], [dir="auto"]')][0] ?? element;
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode();
    if (text === null) return null;
    const range = document.createRange();
    range.selectNodeContents(text);
    return range.getClientRects()[0]?.x ?? null;
  }, row);

async function checkArrows(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const parents = [
    ...new Set(
      desk.seeded.sessions.flatMap(({ parent }) => (parent === undefined ? [] : [parent])),
    ),
  ];
  for (const name of parents) {
    const { title, project, pinned, asks } = desk.session(name);
    if (!pinned && !asks) await desk.openProject(project);
    const row = desk.row(name);
    await row.scrollIntoViewIfNeeded();
    const arrow = main.locator(
      `button[aria-expanded][data-sidebar-action-for="${desk.key(name)}"]`,
    );
    if ((await arrow.count()) === 0) {
      const below = desk.seeded.sessions.filter(({ parent }) => parent === name);
      await desk.problem(
        "arrow is there",
        `“${title}” has ${below.length} below it (${[...new Set(below.map(({ kind }) => kind))].join(", ")}) and no arrow.`,
      );
      continue;
    }
    const start = await titleStart(main, desk.key(name));
    const box = await desk.rect(arrow.first());
    const line = await desk.rect(row);
    if (start === null || box.x + box.width / 2 >= start || box.x - line.x > 60)
      await desk.problem(
        "arrow is at the left",
        `The arrow of “${title}” stands at ${Math.round(box.x)} px, its title at ${Math.round(start ?? 0)} px.`,
      );
    const isOpen = async () => (await arrow.first().getAttribute("aria-expanded")) === "true";
    const children = main.locator(`[data-sidebar-parent="${desk.key(name)}"]`);
    if (await isOpen()) {
      await arrow.first().click();
      await desk.comes(async () => !(await isOpen()));
    }
    await arrow.first().click();
    if (!(await desk.comes(async () => (await isOpen()) && (await children.count()) > 0)))
      await desk.problem(
        "arrow opens the row",
        `A click on the arrow of “${title}” shows nothing below it.`,
      );
    await arrow.first().click();
    if (!(await desk.comes(async () => !(await isOpen()) && (await children.count()) === 0)))
      await desk.problem(
        "arrow opens the row",
        `A second click on the arrow of “${title}” does not close it.`,
      );
  }
  for (const band of await main
    .locator("[data-app-sidebar] button[aria-expanded][data-sidebar-row]")
    .all()) {
    const places = await band.evaluate((element) => {
      const arrow = element.querySelector("svg.lucide")?.getBoundingClientRect();
      const own = element.getBoundingClientRect();
      return {
        name: element.textContent ?? "",
        left: arrow === undefined ? null : arrow.x - own.x,
        width: own.width,
      };
    });
    if (places.left === null || places.left > places.width / 3)
      await desk.problem("arrow is at the left", `“${places.name}” has no arrow at its left.`);
  }
}

async function checkIndents(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  // Helpers show below a session once it is open.
  await desk.open("both-parent");
  for (const name of ["both-parent", "pin-1"]) {
    const arrow = main.locator(
      `button[aria-expanded][data-sidebar-action-for="${desk.key(name)}"]`,
    );
    if ((await arrow.first().getAttribute("aria-expanded")) !== "true") await arrow.first().click();
    await main
      .locator(`[data-sidebar-parent="${desk.key(name)}"]`)
      .first()
      .waitFor();
    const closed = main
      .locator(
        `[data-app-sidebar] button[aria-expanded="false"][data-sidebar-parent^="${desk.key(name)}"]`,
      )
      .first();
    while ((await closed.count()) > 0) {
      await closed.click();
      await desk.settle();
    }
  }
  const rows = await main.evaluate(() => {
    const all = [...document.querySelectorAll("[data-app-sidebar] [data-sidebar-row]")];
    const nameOf = (element: Element) => element.getAttribute("data-sidebar-row") ?? "";
    const isSection = (element: Element) => /^(top:|workspaces$|projects$)/.test(nameOf(element));
    const depth = (element: Element): number => {
      if (isSection(element)) return 0;
      const parent = element.getAttribute("data-sidebar-parent");
      const above = all.find((each) => nameOf(each) === parent);
      return above === undefined ? 1 : depth(above) + 1;
    };
    return all.flatMap((element) => {
      const name = nameOf(element);
      if (/^(shelf:|workspace:)/.test(name)) return [];
      const own = element.hasAttribute("aria-expanded")
        ? element.querySelector("svg.lucide")
        : [
            ...document.querySelectorAll("[data-app-sidebar] button[aria-expanded] > svg.lucide"),
          ].find((arrow) => arrow.parentElement?.getAttribute("data-sidebar-action-for") === name);
      const arrow = own?.getBoundingClientRect();
      const title = element.querySelector('[dir="ltr"], [dir="auto"]')?.getBoundingClientRect();
      const text = (element.textContent ?? "").slice(-30);
      const at = depth(element);
      const settled = [name, element.getAttribute("data-sidebar-parent") ?? ""].some((each) =>
        each.endsWith(":settled"),
      );
      return arrow === undefined
        ? title === undefined || at < 2
          ? []
          : [{ kind: "name", depth: at, x: title.x, text, settled }]
        : [{ kind: "arrow", depth: at, x: arrow.x + arrow.width / 2, text, settled }];
    });
  });
  for (const kind of ["arrow", "name"]) {
    const found = rows.filter((row) => row.kind === kind && !row.settled);
    const levels = [...new Set(found.map((row) => row.depth))].toSorted((a, b) => a - b);
    const starts = levels.map((depth) => {
      const same = found.filter((row) => row.depth === depth);
      return {
        depth,
        first: same[0],
        off: same.filter(({ x }) => Math.abs(x - (same[0]?.x ?? 0)) > 1),
      };
    });
    if (levels.length < 3) {
      await desk.problem(
        "levels are there",
        `Only ${levels.length} levels have a row with ${kind}.`,
      );
      continue;
    }
    for (const { depth, first, off } of starts)
      if (off.length > 0)
        await desk.problem(
          "same width",
          `On level ${depth} the ${kind} of “${first?.text}” stands at ${first?.x.toFixed(1)} px, that of ${off
            .slice(0, 3)
            .map(({ text, x }) => `“${text}” at ${x.toFixed(1)} px`)
            .join(", ")}.`,
        );
    const steps = starts.slice(1).map(({ depth, first }, index) => {
      const before = starts[index];
      return ((first?.x ?? 0) - (before?.first?.x ?? 0)) / (depth - (before?.depth ?? 0));
    });
    if (Math.max(...steps) - Math.min(...steps) > 1.5 || Math.min(...steps) < 6)
      await desk.problem(
        "same width",
        `From level to level the ${kind} goes in by ${steps.map((step) => step.toFixed(1)).join(", ")} px.`,
      );
  }
  const below = rows.find((row) => row.settled && row.kind === "name");
  const beside = rows.find(
    (row) => !row.settled && row.kind === "name" && row.depth === (below?.depth ?? 0) - 1,
  );
  if (below !== undefined && beside !== undefined && below.x - beside.x < 6) {
    const helpers = desk.main.locator("[data-app-sidebar]").getByText(/^Helper \d/);
    if ((await helpers.count()) > 0) await helpers.last().scrollIntoViewIfNeeded();
    await desk.problem(
      "below Settled",
      `“${below.text}” stands under the line “Settled” and goes in by ${(below.x - beside.x).toFixed(1)} px.`,
    );
  }
}

const STATES = [
  { dot: "attention", means: "waiting", places: ["row", "tab", "workspace"] },
  { dot: "long-wait", means: "waiting for long", places: ["row", "tab"] },
  { dot: "working", means: "working", places: ["row", "tab"] },
  { dot: "unread", means: "done", places: ["row", "tab", "project"] },
] as const;

/** Every status dot of the window, with where it is and what makes it paler. */
const statusDots = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-status-dot]")].flatMap((element, index) => {
      const { width } = element.getBoundingClientRect();
      const inTab = element.closest("[data-chat-pane-tab]") !== null;
      const owner = element.closest(
        "[data-chat-pane-tab], [data-workspace], [data-project-folder], [data-sidebar-row], [data-testid='sidebar-project-folder']",
      );
      if (width === 0 || owner === null) return [];
      let opacity = 1;
      for (let up: Element | null = element; up !== null; up = up.parentElement)
        opacity *= Number(getComputedStyle(up).opacity);
      const color = getComputedStyle(element).backgroundColor;
      return [
        {
          index,
          dot: element.getAttribute("data-status-dot"),
          place: inTab
            ? "tab"
            : owner.hasAttribute("data-workspace")
              ? "workspace"
              : owner.matches("[data-project-folder], [data-testid='sidebar-project-folder']")
                ? "project"
                : "row",
          of: (owner.textContent ?? "").slice(0, 40),
          opacity,
          color,
          seeThrough: /\/\s*[\d.]+%?\s*\)$|^rgba\(/.test(color),
        },
      ];
    }),
  );

async function checkColors(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  // A session that works stands in the list “Working” below the projects.
  const shelf = main.locator('[data-sidebar-row="shelf:working"]');
  if (/\b0\b/.test(await shelf.innerText())) {
    await desk.open("work-1");
    await desk.editor().click();
    await main.keyboard.type("Go on");
    await main.keyboard.press("Enter");
  }
  await desk.comes(async () => /\b1\b/.test(await shelf.innerText()));
  if ((await shelf.getAttribute("aria-expanded")) !== "true") await shelf.click();
  await desk.open("work-1");
  await desk.open("ask-1");
  await desk.open("ask-3");
  await desk.open("done-2");
  await desk.open("plain-1");
  await desk.tab("done-2").click({ button: "right" });
  await main.getByRole("menuitem", { name: "Mark unread" }).click();
  await main.locator('[data-chat-pane-tab] [data-status-dot="unread"]').first().waitFor();
  await desk.openProject("weather-station", true);
  const workspaces = main.locator('[data-sidebar-row="workspaces"]');
  if ((await workspaces.getAttribute("aria-expanded")) === "false") await workspaces.click();
  const seen = new Map<string, Array<{ readonly place: string; readonly color: Color }>>();
  const look = async () => {
    await desk.settle();
    for (const found of await statusDots(main)) {
      const state = STATES.find((each) => each.dot === found.dot);
      if (state === undefined) continue;
      const known = seen.get(state.dot) ?? [];
      if (known.some(({ place }) => place === found.place)) continue;
      const mark = main.locator("[data-status-dot]").nth(found.index);
      await mark.scrollIntoViewIfNeeded();
      const dot = { ...found, ...(await desk.rect(mark)) };
      const middle = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
      const paint = await desk.paint({
        x: dot.x - 4,
        y: dot.y - 4,
        width: dot.width + 8,
        height: dot.height + 8,
      });
      const color = paint.at(middle.x, middle.y);
      seen.set(state.dot, [...known, { place: dot.place, color }]);
      if (dot.opacity < 0.99 || dot.seeThrough)
        await desk.problem(
          "strong",
          `“${state.means}” on the ${dot.place} of “${dot.of}” is see-through (${dot.color}, opacity ${dot.opacity.toFixed(2)}).`,
        );
      if (strength(color) < 0.5)
        await desk.problem(
          "strong",
          `“${state.means}” on the ${dot.place} of “${dot.of}” is painted ${hex(color)}, a pale color.`,
        );
      const ground = paint.at(dot.x - 3, middle.y);
      const ring = [-0.5, 0, 0.5, 1, 1.5].map((step) =>
        contrast(paint.at(dot.x + step, middle.y), ground),
      );
      if (Math.max(contrast(color, ground), ...ring) < 3)
        await desk.problem(
          "strong",
          `“${state.means}” on the ${dot.place} of “${dot.of}” hardly stands out from ${hex(ground)}.`,
        );
    }
  };
  await look();
  await desk.openProject("weather-station", false);
  await look();
  await desk.openProject("photo-library", false);
  await look();
  for (const { dot, means, places: wanted } of STATES) {
    const found = seen.get(dot) ?? [];
    const missing = wanted.filter((place) => !found.some((each) => each.place === place));
    if (missing.length > 0)
      await desk.problem("everywhere", `“${means}” has no color on: ${missing.join(", ")}.`);
    const [first, ...others] = found;
    for (const other of others)
      if (first !== undefined && distance(first.color, other.color) > 12)
        await desk.problem(
          "the same everywhere",
          `“${means}” is ${hex(first.color)} on the ${first.place} and ${hex(other.color)} on the ${other.place}.`,
        );
  }
}

async function checkWaiting(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const asking = desk.seeded.sessions.filter(({ asks }) => asks);
  const inList = async () =>
    main.evaluate(() =>
      [...document.querySelectorAll("[data-sidebar-list-top] [data-sidebar-row]")].flatMap(
        (row) => {
          const name = row.getAttribute("data-sidebar-row") ?? "";
          return /waits|Needs input/i.test(row.getAttribute("aria-label") ?? "") ? [name] : [];
        },
      ),
    );
  const listed = await inList();
  const missing = asking.filter(({ name }) => !listed.includes(desk.key(name)));
  if (missing.length > 0)
    await desk.problem(
      "in sight",
      `Not listed as waiting: ${missing.map(({ title }) => `“${title}”`).join(", ")}.`,
    );
  const wrong = listed.filter((name) => !asking.some((each) => desk.key(each.name) === name));
  if (wrong.length > 0)
    await desk.problem(
      "only when asked",
      `Listed as waiting, but asks nothing: ${wrong.join(", ")}.`,
    );
  const count = await main.locator('[data-sidebar-row="top:needs-you"]').innerText();
  if (!new RegExp(`\\b${asking.length}\\b`).test(count))
    await desk.problem(
      "only when asked",
      `The bar says “${count}”, ${asking.length} sessions ask.`,
    );

  const closed = desk.session("ask-closed");
  await desk.openProject(closed.project, false);
  const row = desk.row("ask-closed");
  const plain = desk.row("pin-2");
  await row.scrollIntoViewIfNeeded();
  await main.mouse.move(700, 500);
  const middle = (box: { readonly x: number; readonly y: number; readonly height: number }) => ({
    x: box.x + 130,
    y: box.y + box.height - 3,
    width: 40,
    height: 2,
  });
  const colors = {
    waiting: (await desk.paint(middle(await desk.rect(row)))).most(),
    plain: (await desk.paint(middle(await desk.rect(plain)))).most(),
  };
  if (distance(colors.waiting, colors.plain) < 40)
    await desk.problem(
      "easy to see",
      `The row of “${closed.title}” is ${hex(colors.waiting)}, a plain row ${hex(colors.plain)}.`,
    );
  if ((await row.locator("[data-status-dot]").count()) === 0)
    await desk.problem("easy to see", `The row of “${closed.title}” has no mark.`);

  await desk.open("ask-closed");
  await desk.open("pin-2");
  await desk.open("pin-3");
  await main.mouse.move(700, 500);
  await desk.settle();
  const strip = (box: { readonly x: number; readonly y: number; readonly width: number }) => ({
    x: box.x + 12,
    y: box.y + 4,
    width: box.width - 40,
    height: 4,
  });
  const tabs = {
    waiting: (await desk.paint(strip(await desk.rect(desk.tab("ask-closed"))))).most(),
    plain: (await desk.paint(strip(await desk.rect(desk.tab("pin-2"))))).most(),
  };
  if (distance(tabs.waiting, tabs.plain) < 40)
    await desk.problem(
      "easy to see on its tab",
      `The tab of “${closed.title}” is ${hex(tabs.waiting)}, a plain tab ${hex(tabs.plain)}.`,
    );
  const marked = await main.locator("[data-chat-pane-tab][data-needs-you]").allInnerTexts();
  if (marked.length !== 1 || marked[0]?.includes(closed.title) !== true)
    await desk.problem("only when asked", `Marked as waiting: ${marked.length} tabs, 1 asks.`);

  const tray = desk.app.pages().find((page) => page.url().includes("#/tray-window"));
  if (tray === undefined)
    desk.notCheckedHere("The list at the tray icon: this screen has no tray.");
  else {
    const says = (await tray.locator("body").innerText()).replaceAll(/\s+/g, " ");
    const number = /Waiting for you (\d+)/.exec(says)?.[1];
    if (number !== String(asking.length))
      await desk.problem(
        "only when asked",
        `The list at the tray icon says ${number ?? "nothing"} waiting, ${asking.length} sessions ask.`,
      );
  }
}

export const LIST_LINES: ReadonlyArray<OwnerLine> = [
  {
    number: 1,
    says: "Sessions that wait and pinned ones stay fixed on top, however many; workspaces and group headers stay too; only the projects scroll.",
    group: "list",
    check: checkFixedParts,
    breaks: [
      {
        how: "A script gives the part above the projects a wheel scroll of its own.",
        part: "stays",
        script: `(() => { const top = document.querySelector("[data-sidebar-list-top]"); let moved = 0; addEventListener("wheel", (event) => { moved = Math.max(0, moved + event.deltaY); top.style.transform = "translateY(-" + Math.min(moved, 200) + "px)"; }, true); })()`,
      },
      {
        how: "A style limits the part above the projects to 300 px.",
        part: "all in sight",
        css: "[data-sidebar-list-top] { max-height: 300px !important; }",
      },
    ],
  },
  {
    number: 2,
    says: "The arrow to open or close a row is at the left, and there whenever something is below it.",
    group: "list",
    check: checkArrows,
    breaks: [
      {
        how: "A style puts the arrows of sessions at the right end of their rows.",
        part: "arrow is at the left",
        css: "[data-app-sidebar] button[data-sidebar-action-for][aria-expanded] { justify-self: end !important; }",
      },
      {
        how: "A script takes the arrow of a session with side chats away.",
        part: "arrow is there",
        script: `(() => { const style = document.createElement("style"); document.head.append(style); setInterval(() => document.querySelectorAll('[data-sidebar-action-for$="side-parent"][aria-expanded]').forEach((arrow) => arrow.removeAttribute("aria-expanded")), 50); })()`,
      },
    ],
  },
  {
    number: 3,
    says: "Every level is indented by the same width.",
    group: "list",
    check: checkIndents,
    breaks: [
      {
        how: "A style moves the rows below a session in by 7 px more.",
        part: "same width",
        css: '[data-app-sidebar] [data-sidebar-row*="side-chat-"] { margin-inline-start: 7px !important; }',
      },
    ],
  },
  {
    number: 4,
    says: "The colors for waiting, working and done are strong, never pale, and the same everywhere.",
    group: "list",
    check: checkColors,
    breaks: [
      {
        how: "A style makes every status dot half see-through.",
        part: "strong",
        css: "[data-status-dot] { opacity: 0.5 !important; }",
      },
      {
        how: "A style gives the dots on tabs a color of their own.",
        part: "the same everywhere",
        css: "[data-chat-pane-tab] [data-status-dot] { background-color: #d946ef !important; }",
      },
    ],
  },
  {
    number: 5,
    says: "A session that waits for you is easy to see, also in a closed project and on its tab; “waiting for you” stands there only when something is really asked.",
    group: "list",
    check: checkWaiting,
    breaks: [
      {
        how: "A script takes the waiting session of the closed project out of the list on top.",
        part: "in sight",
        script: `document.querySelector('[data-thread-item$="ask-closed"] [data-sidebar-row]').removeAttribute("aria-label")`,
      },
      {
        how: "A style takes the yellow from the tabs.",
        part: "easy to see on its tab",
        css: "[data-chat-pane-tab], [data-chat-pane-tab] * { background-color: #c4c9ce !important; background-image: none !important; }",
      },
      {
        how: "A script marks a pinned session as waiting.",
        part: "only when asked",
        script: `document.querySelector('[data-sidebar-row$="owner-lines-pin-3"]').setAttribute("aria-label", "Kept in sight 3, Asks a question and waits")`,
      },
    ],
  },
];
