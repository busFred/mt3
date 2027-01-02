/// <reference lib="dom" />
// Lines 12, 13, 15 and 16: how the app looks, and that no setting is lost.
import type { Locator, Page } from "playwright-core";

import { contrast, type Desk, distance, fromHex, hex, type OwnerLine, strength } from "../desk.ts";
import { checkSettings } from "./settings.ts";
import theme from "../theme.json" with { type: "json" };

const { colors } = theme;

async function checkMessageBox(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const look = async (where: string, page: Page = main) => {
    const pane = desk.activePane(page);
    const buttons = await desk.rect(pane.locator("[data-composer-format-bar]").first());
    const text = await desk.rect(desk.editor(page));
    const bar = (await desk.paint(buttons, page)).most();
    const box = (
      await desk.paint({ ...text, x: text.x + text.width / 2, width: text.width / 2 - 4 }, page)
    ).most();
    if (distance(box, fromHex(colors["editor.background"])) > 4)
      await desk.problem(
        "box has the theme's color",
        `${where}: the box is ${hex(box)}, the theme's editor is ${colors["editor.background"]}.`,
        page,
      );
    if (strength(bar) > 0.08 || contrast(bar, box) < 1.25)
      await desk.problem(
        "gray row of buttons",
        `${where}: the row of buttons is ${hex(bar)} over a box of ${hex(box)}.`,
        page,
      );
    if (buttons.y + buttons.height > text.y + 1)
      await desk.problem(
        "gray row of buttons",
        `${where}: the row of buttons is not above the text.`,
        page,
      );
  };
  await desk.open("pin-2");
  await look("A session");
  await desk.editor().click();
  await main.keyboard.type("Some text");
  await look("A session with text");
  await desk.open("ask-1");
  await look("A session that asks");
  await desk.resize(desk.SMALL_WINDOW);
  await look("A small window");
  await desk.resize(desk.WINDOW);
  const own = await desk.workspaceWindow("paper-week");
  await desk.open("ask-2", own);
  await look("The window of a workspace", own);
  await own.close();
}

/** Remembers in the page where its parts stand; `moved` says which of them stand elsewhere now. */
const remember = (page: Page) =>
  page.evaluate(() => {
    const parts = [
      ...document.querySelectorAll(
        "button, [role=button], [role=tab], header, form, [data-timeline-row-id], [data-sidebar-row]",
      ),
    ].map((element) => ({ element, was: element.getBoundingClientRect() }));
    Object.assign(window, { ownerLineParts: parts });
  });

const moved = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { ownerLineParts } = window as unknown as {
      readonly ownerLineParts: ReadonlyArray<{ readonly element: Element; readonly was: DOMRect }>;
    };
    return ownerLineParts
      .flatMap(({ element, was }) => {
        const is = element.getBoundingClientRect();
        // What comes and goes is not a move.
        if (is.width === 0 || was.width === 0) return [];
        const change = Math.max(
          Math.abs(is.x - was.x),
          Math.abs(is.y - was.y),
          Math.abs(is.width - was.width),
          Math.abs(is.height - was.height),
        );
        const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
        return change > 0.6 ? [`“${name.slice(0, 40)}” by ${change.toFixed(1)} px`] : [];
      })
      .slice(0, 3)
      .join(", ");
  });

async function checkNothingMoves(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  await desk.open("pin-2");
  await desk.open("ask-1");
  await main.mouse.move(760, 300);
  // A home that never ran has no saved list of models: until it comes, the button says so and is wider.
  await desk.activePane().locator("form").getByText("Unavailable").waitFor({
    state: "hidden",
    timeout: 20_000,
  });
  await desk.settle();
  await remember(main);
  const buttons = await main.evaluate(() =>
    [...document.querySelectorAll("button, [role=button], [role=tab]")].flatMap((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const spot = { x: x + width / 2, y: y + height / 2 };
      const at = document.elementFromPoint(spot.x, spot.y);
      const name = (element.getAttribute("aria-label") ?? element.textContent ?? "")
        .trim()
        .slice(0, 40);
      return width > 0 && at !== null && element.contains(at) ? [{ ...spot, name }] : [];
    }),
  );
  if (buttons.length < 30)
    await desk.problem("hover", `Only ${buttons.length} buttons are in sight.`);
  let told = 0;
  for (const { x, y, name } of buttons) {
    await main.mouse.move(x, y);
    const parts = await moved(main);
    if (parts !== "") {
      await desk.problem("hover", `The mouse over “${name}” moves ${parts}.`);
      if (++told === 3) break;
    }
  }
  await main.mouse.move(760, 300);
  await desk.settle();

  const touch = await main.context().newCDPSession(main);
  await remember(main);
  const pane = desk.activePane();
  const targets: ReadonlyArray<readonly [string, Locator]> = [
    ["the title of the chat", pane.locator("header[data-chat-header]")],
    ["the message box", desk.editor()],
    ["a message", pane.locator("[data-timeline-row-id][data-message-role]").first()],
    ["the row that is open", desk.row("ask-1")],
  ];
  for (const [name, target] of targets) {
    const { x, y, width, height } = await desk.rect(target);
    const point = { x: x + width * 0.6, y: y + Math.min(height / 2, 12) };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const during = await moved(main);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await desk.settle();
    const parts = during || (await moved(main));
    if (parts !== "") await desk.problem("finger tap", `A tap on ${name} moves ${parts}.`);
  }
  await touch.detach();
}

/** Every painted part with round corners that is not round by its meaning. */
const roundParts = (page: Page) =>
  page.evaluate(() => {
    const ROUND =
      "[data-status-dot], [role=switch], [role=switch] *, [role=radio], [role=radio] *, [type=radio], [data-slot*=slider], [data-slot*=slider] *, [type=range], .animate-spin, [data-slot*=avatar], [data-slot*=avatar] *, [data-slot*=radio], [data-slot*=radio] *, [data-slot*=switch], [data-slot*=switch] *, [data-slot*=spinner], svg *";
    const found = new Map<string, string>();
    for (const element of document.querySelectorAll("body *")) {
      const { width, height } = element.getBoundingClientRect();
      if (width < 4 || height < 4 || element.matches(ROUND)) continue;
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(element);
      const radius = Math.max(
        Number.parseFloat(style.borderTopLeftRadius),
        Number.parseFloat(style.borderTopRightRadius),
        Number.parseFloat(style.borderBottomLeftRadius),
        Number.parseFloat(style.borderBottomRightRadius),
      );
      if (!(radius > 0.5)) continue;
      const clear = (color: string) => color === "transparent" || /[,/]\s*0\)$/.test(color);
      const isPainted =
        !clear(style.backgroundColor) ||
        style.backgroundImage !== "none" ||
        (Number.parseFloat(style.borderTopWidth) > 0 && !clear(style.borderTopColor)) ||
        element instanceof HTMLImageElement;
      if (!isPainted) continue;
      // A small mark as wide as it is high is a dot or the circle of a choice.
      if (Math.abs(width - height) < 1 && width <= 20 && radius >= width / 2 - 0.5) continue;
      const name =
        element.getAttribute("aria-label") ??
        element.getAttribute("data-slot") ??
        (element.textContent ?? "").trim().slice(0, 30);
      found.set(`${element.tagName.toLowerCase()} “${name}”`, `${Math.round(radius * 10) / 10} px`);
    }
    return [...found].map(([name, radius]) => `${name} ${radius}`);
  });

async function checkSquareAndTheme(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const square = async (where: string, page: Page = main) => {
    const round = await roundParts(page);
    if (round.length > 0)
      await desk.problem(
        "square corners",
        `${where}: ${round.length} parts are round: ${round.slice(0, 5).join(", ")}.`,
        page,
      );
  };
  const painted = async (
    what: string,
    name: keyof typeof colors,
    target: Locator,
    part: (box: { x: number; y: number; width: number; height: number }) => typeof box = (box) =>
      box,
  ) => {
    const color = (await desk.paint(part(await desk.rect(target)))).most();
    if (distance(color, fromHex(colors[name])) > 4)
      await desk.problem(
        "colors of the theme",
        `${what} is ${hex(color)}, the theme file says ${colors[name]} (${name}).`,
      );
  };
  await desk.open("pin-2");
  await desk.open("ask-1");
  await desk.open("pin-3");
  await main.mouse.move(760, 300);
  await square("The main window");
  await painted("The session list", "sideBar.background", desk.row("pin-5"));
  await painted(
    "The chat",
    "editor.background",
    desk.activePane().locator("header[data-chat-header]"),
    (header) => ({ ...header, y: header.y + header.height + 2 }),
  );
  const [title, tools] = [
    (
      await desk.paint(await desk.rect(desk.activePane().locator("header[data-chat-header]")))
    ).most(),
    (
      await desk.paint(await desk.rect(desk.activePane().locator("[data-composer-format-bar]")))
    ).most(),
  ];
  if (distance(title, tools) > 4)
    await desk.problem(
      "title bar has the gray of the tools",
      `The title bar is ${hex(title)}, the row of buttons above the message box ${hex(tools)}.`,
    );
  await painted("The tab in front", "tab.activeBackground", desk.tab("pin-3"));
  // The other tabs have the bar's color on purpose, not `tab.inactiveBackground`.
  await painted("Another tab", "titleBar.activeBackground", desk.tab("pin-2"));
  await painted(
    "The title bar",
    "titleBar.activeBackground",
    main.locator("header[data-chat-pane-title-bar]").first(),
    (box) => ({
      ...box,
      x: box.x + box.width * 0.6,
      width: box.width * 0.2,
    }),
  );

  const inMenu = async (where: string, open: () => Promise<void>, shows: Locator) => {
    await open();
    await shows.first().waitFor();
    await desk.settle();
    await square(where);
    await main.keyboard.press("Escape");
    await shows.first().waitFor({ state: "hidden" });
  };
  const menu = main.getByRole("menu");
  await inMenu("The menu of a tab", () => desk.tab("pin-3").click({ button: "right" }), menu);
  await inMenu(
    "The list of all tabs",
    () => main.locator('[aria-label="All tabs and layout"]').first().click(),
    menu,
  );
  await inMenu(
    "The menu of the app",
    () => main.locator('button[aria-label^="Menu"]').first().click(),
    menu,
  );
  await inMenu(
    "Columns and line width",
    () => desk.activePane().locator('[aria-label^="Columns and line width: "]').first().click(),
    main.getByRole("button", { name: "More columns" }),
  );
  await inMenu(
    "The command palette",
    () => main.keyboard.press("Control+Shift+P"),
    main.getByRole("option"),
  );
  await desk.selectTab("ask-1");
  await square("A question card");
  await inMenu(
    "A question as a large window",
    () => desk.activePane().getByRole("button", { name: "Open the question large" }).click(),
    main.getByRole("dialog"),
  );
  await main.locator('button[data-workspace="shop-launch"]').click({ button: "right" });
  await main.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = main.getByRole("dialog").filter({ hasText: "Edit workspace" });
  await dialog.waitFor();
  await desk.settle();
  await square("The window of a workspace's name");
  await painted(
    "The main button",
    "button.background",
    dialog.getByRole("button", { name: "Save" }),
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  const settings = await desk.settingsWindow("look-chat");
  await square("The settings window", settings);
  await settings.close({ runBeforeUnload: false });
}

export const LOOK_LINES: ReadonlyArray<OwnerLine> = [
  {
    number: 12,
    says: "The message box keeps the chosen look: a box in the color of the page (the theme's editor) and a gray row of buttons.",
    group: "look",
    check: checkMessageBox,
    breaks: [
      {
        how: "A style paints the message box yellow.",
        part: "box has the theme's color",
        css: "[data-chat-composer-body] { background: #ffe98a !important; }",
      },
      {
        how: "A style takes the gray from the row of buttons.",
        part: "gray row of buttons",
        css: "[data-composer-format-bar] { background: #fdfdf0 !important; }",
      },
    ],
  },
  {
    number: 13,
    says: "No button moves on hover, and nothing jumps on a finger tap.",
    group: "look",
    check: checkNothingMoves,
    breaks: [
      {
        how: "A style moves each button by 2 px under the mouse.",
        part: "hover",
        css: "button:hover { margin-left: 2px !important; }",
      },
      {
        how: "A script makes the rows of the session list higher for a finger.",
        part: "finger tap",
        script: `addEventListener("touchstart", () => { const style = document.createElement("style"); style.textContent = "[data-sidebar-row] { min-height: 60px !important; }"; document.head.append(style); }, true)`,
      },
    ],
  },
  {
    number: 15,
    says: "Square corners, and the colors of the VS Code theme file.",
    group: "look",
    check: checkSquareAndTheme,
    breaks: [
      {
        how: "A style rounds all buttons.",
        part: "square corners",
        css: "button { border-radius: 6px !important; }",
      },
      {
        how: "A style gives the session list a color of its own.",
        part: "colors of the theme",
        css: "[data-app-sidebar] * { background-color: #eef3ff !important; }",
      },
    ],
  },
  {
    number: 16,
    says: "No setting disappears when a page is rebuilt.",
    group: "look",
    check: checkSettings,
    breaks: [
      {
        how: "A style takes a setting off its page.",
        part: "no setting is lost",
        css: '[id="follow-up-behavior"] { display: none !important; }',
      },
    ],
  },
];
