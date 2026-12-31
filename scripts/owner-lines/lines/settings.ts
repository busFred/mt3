/// <reference lib="dom" />
import type { Locator, Page } from "playwright-core";

import type { Desk } from "../desk.ts";
import { MACHINES } from "../home.ts";
import moved from "../settings-moved.json" with { type: "json" };
import known from "../settings.json" with { type: "json" };

/** Screens behind a row of a page, by address; the thing they are about is in the seeded home. */
const BEHIND_A_ROW = [
  ["keyboard", "keys"],
  ["agents-accounts", `account:${encodeURIComponent(`${MACHINES.first}|devReplay`)}`],
  ["machines-list", `machine:${MACHINES.first}`],
] as const;

/** Every setting that the settings window shows, as "page/setting". */
export async function settingsOf(desk: Desk) {
  const page = await desk.settingsWindow("look-theme");
  const found = new Set<string>();
  const heading = page.locator("main h1").first();
  const read = async (at: Page) => {
    const rows = () =>
      at
        .locator("[data-slot=setting-row][id]")
        .evaluateAll((all) => all.filter((row) => row.checkVisibility()).map((row) => row.id));
    let last = await rows();
    // A part that loads later comes in within a few pictures.
    await desk.comes(async () => {
      await at.waitForTimeout(150);
      // Asked before the rows, which take the place of the skeleton in one step.
      const isLoading = (await at.locator("main [data-slot=skeleton]").count()) > 0;
      const now = await rows();
      const isSame = !isLoading && now.length === last.length;
      last = now;
      return isSame;
    }, 5_000);
    const name = /settings-window\/([a-z-]+)/.exec(at.url())?.[1] ?? "";
    for (const id of last) found.add(`${name}/${id}`);
  };
  const press = async (target: Locator) => {
    const name = (await target.innerText()).trim();
    await target.click();
    await desk.comes(
      async () =>
        (await target.getAttribute("aria-current")) === "page" &&
        (await heading.innerText({ timeout: 1_000 }).catch(() => "")).trim() === name,
      10_000,
    );
  };
  const list = page.getByRole("navigation", { name: "Settings" });
  // Group by group, as opening a page can close the group before it.
  const groups = list.locator("ul").first().locator(":scope > li");
  const count = await groups.count();
  for (let index = 0; index < count; index++) {
    const group = groups.nth(index);
    const head = group.getByRole("button").first();
    const isOpen = await head.getAttribute("aria-expanded");
    if (isOpen === null) {
      await press(head);
      await read(page);
      continue;
    }
    if (isOpen === "false") await head.click();
    const pages = group.locator("li button");
    await pages.first().waitFor();
    const inside = await pages.count();
    for (let at = 0; at < inside; at++) {
      await press(pages.nth(at));
      await read(page);
    }
  }
  for (const [name, screen] of BEHIND_A_ROW) {
    const before = await heading.innerText();
    await page.evaluate((hash) => {
      location.hash = hash;
    }, `#/settings-window/${name}?screen=${screen}`);
    await desk.comes(
      async () => (await heading.innerText({ timeout: 1_000 }).catch(() => before)) !== before,
      5_000,
    );
    await read(page);
  }
  await page.evaluate(() => {
    location.hash = "#/settings-window/git-projects";
  });
  await page
    .locator("main")
    .getByRole("button", { name: /online-store/ })
    .first()
    .click();
  await desk.comes(async () => (await heading.innerText()) === "online-store", 5_000);
  await read(page);
  return { page, settings: [...found].toSorted() };
}

export async function checkSettings(desk: Desk) {
  await desk.fresh();
  let { page, settings } = await settingsOf(desk);
  const missing = () =>
    known.filter((each) => !settings.includes(each) && !Object.hasOwn(moved, each));
  if (missing().length > 0) {
    // A slow computer can show a row after the first look.
    await page.close({ runBeforeUnload: false });
    const again = await settingsOf(desk);
    page = again.page;
    settings = [...new Set([...settings, ...again.settings])];
  }
  const lost = missing();
  const tell = (each: string) => {
    const [, id] = each.split("/");
    const other = settings.find((now) => now.endsWith(`/${id}`));
    return other === undefined ? `${each} is gone` : `${each} is ${other} now`;
  };
  if (lost.length > 0)
    await desk.problem(
      "no setting is lost",
      `${lost.map(tell).join(", ")}. Name it in settings-moved.json if that is meant.`,
      page,
    );
  const isNew = settings.filter((each) => !known.includes(each));
  if (isNew.length > 0)
    await desk.problem(
      "the list is complete",
      `Not in settings.json yet: ${isNew.join(", ")}. Add with --save-settings.`,
      page,
    );
  await page.close({ runBeforeUnload: false });
}
