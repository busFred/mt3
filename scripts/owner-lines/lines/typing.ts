/// <reference lib="dom" />
// Lines 10, 11 and 14: what is typed, emptied, stopped and deleted.
import type { Locator, Page } from "playwright-core";

import { AGENT_LIMIT, type Desk, type OwnerLine, PICTURE } from "../desk.ts";

const textOf = async (editor: Locator) =>
  (await editor.innerText()).replaceAll("\u200b", "").trim();

async function checkTextStays(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  const expectText = async (when: string, part: string, wanted: string) => {
    if (await desk.comes(async () => (await textOf(desk.editor())).includes(wanted), 1_500)) return;
    const mine = desk.activePane().getByRole("tab", { name: "My message" });
    if (await mine.isVisible()) {
      await mine.click();
      if (await desk.comes(async () => (await textOf(desk.editor())).includes(wanted), 1_500))
        return;
    }
    await desk.problem(
      part,
      `${when}: “${wanted}” is gone, the box says “${await textOf(desk.editor())}”.`,
    );
  };

  // A question that comes while something is typed.
  const waiting = await main
    .locator("[data-sidebar-list-top] [data-sidebar-row]")
    .evaluateAll((all) => all.map((row) => row.getAttribute("data-sidebar-row") ?? ""));
  const asker = ["asks-later-1", "asks-later-2", "asks-later-3", "asks-later-4"].find(
    (name) => !waiting.includes(desk.key(name)),
  );
  if (asker === undefined) throw new Error("Every session that can still ask has asked already.");
  await desk.open(asker);
  await desk.editor().click();
  await main.keyboard.type("Ask me");
  await main.keyboard.press("Enter");
  await desk.comes(async () => (await textOf(desk.editor())) === "");
  await main.keyboard.type("Half a thought");
  await desk.tab(asker).locator("xpath=self::*[@data-needs-you]").waitFor({ timeout: AGENT_LIMIT });
  await desk.settle();
  await expectText("After a question came", "when a question comes", "Half a thought");

  // Two texts in one question card, then other tabs.
  await desk.open("pin-3");
  await desk.open("ask-1");
  await desk.editor().click();
  await main.keyboard.type("Only for the shop");
  const tabs = desk.activePane();
  await tabs.getByRole("tab", { name: "My message" }).click();
  await desk.editor().click();
  await main.keyboard.type("And one more thing");
  await desk.selectTab("pin-3");
  await desk.selectTab("ask-1");
  await tabs.getByRole("tab", { name: "My message" }).click();
  await desk.settle();
  await expectText("After another tab", "in a question card", "And one more thing");
  await tabs.getByRole("tab", { name: "Answer" }).click();
  await desk.settle();
  if (!(await textOf(desk.editor())).includes("Only for the shop"))
    await desk.problem(
      "in a question card",
      `After another tab the answer says “${await textOf(desk.editor())}”, not “Only for the shop”.`,
    );

  await desk.selectTab("pin-3");
  await desk.editor().click();
  await main.keyboard.type("Look at this ");
  await desk.paste("picture");
  const picture = desk.activePane().locator(PICTURE).first();
  await picture.waitFor();
  await desk.selectTab("ask-1");
  await desk.selectTab("pin-3");
  await expectText("After another tab", "after a change of tab", "Look at this");
  if ((await picture.count()) === 0)
    await desk.problem("after a change of tab", "After another tab the picture is gone.");
  else {
    await picture.getByRole("button", { name: /^Preview/ }).click();
    const large = main
      .getByRole("dialog")
      .filter({ has: main.locator("img") })
      .first();
    await large.waitFor();
    await main.keyboard.press("Escape");
    await large.waitFor({ state: "hidden" });
    await desk.settle();
    await expectText("After a picture was large", "after a large picture", "Look at this");
    if ((await picture.count()) === 0)
      await desk.problem("after a large picture", "After a picture was large it is gone.");
  }
}

async function checkEmptying(desk: Desk) {
  const { main } = desk;
  await desk.fresh();
  await desk.open("pin-4");
  const pane = desk.activePane();
  for (const keys of ["Delete", "Control+x"]) {
    await desk.editor().click();
    await main.keyboard.type("Read ");
    await desk.paste("link");
    await main.keyboard.type(" and look at ");
    await desk.paste("picture");
    await pane.locator(PICTURE).first().waitFor();
    if ((await textOf(desk.editor())) === "") throw new Error("The message box took no text.");
    await main.keyboard.press("Control+a");
    await main.keyboard.press(keys);
    await desk.comes(async () => (await textOf(desk.editor())) === "", 1_500);
    await desk.settle();
    const left = [
      ...((await textOf(desk.editor())) === "" ? [] : [`“${await textOf(desk.editor())}”`]),
      ...((await pane.locator(PICTURE).count()) === 0 ? [] : ["the picture"]),
      ...((await desk.editor().locator("a, [data-lexical-decorator], img").count()) === 0
        ? []
        : ["a link"]),
    ];
    if (left.length > 0)
      await desk.problem(
        "message box",
        `After Ctrl+A and ${keys} there is still ${left.join(", ")}.`,
      );
  }
  const emptied = async (what: string, field: Locator) => {
    await field.waitFor();
    for (const keys of ["Delete", "Control+x"]) {
      await field.click();
      if ((await field.inputValue()) === "") throw new Error(`${what} took no text.`);
      await main.keyboard.press("Control+a");
      await main.keyboard.press(keys);
      const value = await field.inputValue();
      if (value !== "")
        await desk.problem(
          "name fields",
          `${what}: after Ctrl+A and ${keys} it still says “${value}”.`,
        );
      await main.keyboard.type("Another name");
    }
  };
  await desk.tab("pin-4").click({ button: "right" });
  await main.getByRole("menuitem", { name: "Rename…" }).click();
  await main.locator("input:focus").waitFor();
  await emptied("Name of a session", main.locator("input:focus"));
  await main.keyboard.press("Escape");
  await main.locator('button[data-workspace="shop-launch"]').click({ button: "right" });
  await main.getByRole("menuitem", { name: "Edit" }).click();
  const dialog = main.getByRole("dialog").filter({ hasText: "Edit workspace" });
  await emptied("Name of a workspace", dialog.getByRole("textbox").first());
  await dialog.getByRole("button", { name: "Cancel" }).click();
}

/** What the window says beside a button after its first click. */
/** A hint in sight that asks for one more click, not the one with the button's name. */
const asksAgain = async (page: Page) => {
  const hint = page
    .locator("[data-slot=tooltip-popup]")
    .filter({ hasText: /again/i, visible: true });
  return (await hint.count()) > 0;
};

async function checkSecondClick(desk: Desk) {
  const { main } = desk;
  desk.withSettings({ followUpBehavior: "queue" });
  await desk.fresh();
  const pressTwice = async (
    what: string,
    button: Locator,
    isStillThere: () => Promise<boolean>,
  ) => {
    await button.click();
    const says = await desk.comes(() => asksAgain(main), 1_500);
    await desk.settle();
    if (!(await isStillThere())) {
      await desk.problem("first click does nothing", `One click on “${what}” does it at once.`);
      return;
    }
    if (!says)
      await desk.problem(
        "says so",
        `After the first click on “${what}” nothing says that it needs another.`,
      );
    await button.click();
    if (!(await desk.comes(async () => !(await isStillThere()), 6_000)))
      await desk.problem("second click does it", `Two clicks on “${what}” do nothing.`);
  };

  const asking = await main
    .locator("[data-sidebar-list-top] [data-sidebar-row]")
    .evaluateAll((all) => all.map((row) => row.getAttribute("data-sidebar-row") ?? ""));
  const question = ["ask-closed", "ask-3", "ask-pinned", "ask-2"].find((name) =>
    asking.includes(desk.key(name)),
  );
  if (question === undefined) throw new Error("No question is left to dismiss.");
  await desk.open(question);
  const card = desk.activePane().locator("[data-question-card]").first();
  await desk.activePane().locator("[data-pending-user-input-dismiss]").first().click();
  const asks = main.getByRole("alertdialog");
  if (!(await desk.comes(() => asks.isVisible(), 2_000)) || !(await card.isVisible()))
    await desk.problem(
      "first click does nothing",
      "One click on “Dismiss” of a question does it at once.",
    );
  else {
    await asks.getByRole("button", { name: "Dismiss" }).click();
    if (!(await desk.comes(async () => !(await card.isVisible()), 6_000)))
      await desk.problem("second click does it", "“Dismiss” of a question does nothing.");
  }

  const working = main.locator('[data-chat-pane-tab] [data-status-dot="working"]');
  const shelf = main.locator('[data-sidebar-row="shelf:working"]');
  if (
    !/\b0\b/.test(await shelf.innerText()) &&
    (await shelf.getAttribute("aria-expanded")) !== "true"
  )
    await shelf.click();
  await desk.open("work-1");
  const say = async (text: string) => {
    await desk.editor().click();
    await main.keyboard.type(text);
    await main.keyboard.press("Enter");
  };
  if ((await working.count()) === 0) await say("Go on");
  await working.first().waitFor({ timeout: AGENT_LIMIT });
  await say("Then this");
  const queued = desk.activePane().getByRole("button", { name: "Remove queued message" });
  if (await desk.comes(async () => (await queued.count()) > 0, 5_000))
    await pressTwice(
      "Remove a queued message",
      queued.first(),
      async () => (await queued.count()) > 0,
    );
  else await desk.problem("second click does it", "A queued message has no button to remove it.");
  await pressTwice(
    "Stop",
    desk.activePane().getByRole("button", { name: /^Stop/ }).first(),
    async () => (await working.count()) > 0,
  );

  // Menu entries that delete ask in a window of their own.
  await desk.tab("work-1").click({ button: "right" });
  await main.getByRole("menuitem", { name: "Delete…" }).click();
  if (await desk.comes(() => asks.isVisible(), 4_000))
    await asks.getByRole("button", { name: "Cancel" }).click();
  else await desk.problem("first click does nothing", "“Delete…” of a session deletes it at once.");
  await desk.settle();
  const workspace = main.locator('button[data-workspace="shop-launch"]');
  await workspace.click({ button: "right" });
  await main.getByRole("menuitem", { name: "Delete workspace" }).click();
  if (await desk.comes(() => asks.isVisible(), 1_500))
    await asks.getByRole("button", { name: "Cancel" }).click();
  else {
    const undo = main.getByRole("button", { name: "Undo" });
    const canUndo = await undo.isVisible();
    if ((await workspace.count()) === 0)
      await desk.problem(
        "workspace",
        `One click on “Delete workspace” deletes it${canUndo ? ", with “Undo” for ten seconds" : ""}.`,
      );
    if (canUndo) await undo.click();
  }
}

const CLEAR = `(editor) => { editor.focus(); document.execCommand("selectAll"); document.execCommand("delete"); }`;
const EDITOR = `document.querySelector('section[data-chat-pane-focused="true"] [data-testid=composer-editor]')`;

export const TYPING_LINES: ReadonlyArray<OwnerLine> = [
  {
    number: 10,
    says: "Typed text is never lost: when a question comes, in a question card, after switching tabs, after enlarging a picture.",
    group: "typing",
    check: checkTextStays,
    breaks: [
      {
        how: "A script empties the message box as soon as the session asks.",
        part: "when a question comes",
        script: `setInterval(() => { const editor = ${EDITOR}; if (editor?.innerText.includes("Half") && document.querySelector("[data-chat-pane-tab][data-needs-you]")) (${CLEAR})(editor); }, 100)`,
      },
      {
        how: "A script empties the message box when another tab is pressed.",
        part: "after a change of tab",
        script: `addEventListener("pointerdown", (event) => { const editor = ${EDITOR}; if (editor?.innerText.includes("Look") && event.target.closest?.("[data-chat-pane-tab]")) (${CLEAR})(editor); }, true)`,
      },
    ],
  },
  {
    number: 11,
    says: "Ctrl+A with Delete or Ctrl+X empties the message box, with its pictures and links, and any name field.",
    group: "typing",
    check: checkEmptying,
    breaks: [
      {
        how: "A script swallows Delete.",
        part: "message box",
        script: `addEventListener("keydown", (event) => { if (event.key === "Delete") { event.preventDefault(); event.stopImmediatePropagation(); } }, true)`,
      },
      {
        how: "A script swallows Ctrl+X in fields of one line.",
        part: "name fields",
        script: `addEventListener("keydown", (event) => { if (event.key === "x" && event.ctrlKey && event.target.tagName === "INPUT") { event.preventDefault(); event.stopImmediatePropagation(); } }, true)`,
      },
    ],
  },
  {
    number: 14,
    says: "Buttons that stop or delete need a second click and say so after the first.",
    group: "typing",
    check: checkSecondClick,
    breaks: [
      {
        how: "A script gives such a button its second click by itself.",
        part: "first click does nothing",
        script: `document.addEventListener("click", (event) => { const button = event.target.closest?.("button"); setTimeout(() => { if (button?.hasAttribute("data-asks")) button.click(); }, 60); }, true)`,
      },
      {
        how: "A style hides the hint.",
        part: "says so",
        css: "[data-slot=tooltip-popup] { display: none !important; }",
      },
    ],
  },
];
