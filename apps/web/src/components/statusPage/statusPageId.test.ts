import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { groupOfPage, groupStatusPageId, isStatusPage } from "./statusPageId";

const isPageId = Schema.is(SessionUpdateId);

it("finds the group of a page by itself, whichever sessions are in it", () => {
  const shop = { id: "Shop_launch".padEnd(64, "X"), name: "Shop launch" };
  const garden = { id: "garden", name: "Garden" };
  const pageId = groupStatusPageId(shop.id);
  expect(isPageId(pageId)).toBe(true);
  expect(isStatusPage(pageId)).toBe(true);

  const [first, second] = [{ group: shop }, { group: shop }];
  expect(groupOfPage(pageId, [first, second], shop)).toBe(shop);
  // The session the page was opened at left for another group, or is deleted.
  expect(groupOfPage(pageId, [{ group: garden }, second], garden)).toBe(shop);
  expect(groupOfPage(pageId, [second], null)).toBe(shop);
  expect(groupOfPage(pageId, [{ group: garden }, { group: null }], null)).toBeNull();
});

it("still opens a tab from before pages named their group", () => {
  const garden = { id: "garden", name: "Garden" };
  expect(isStatusPage("status-group")).toBe(true);
  expect(groupOfPage("status-group", [], garden)).toBe(garden);
});
