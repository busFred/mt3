import { expect, it } from "vite-plus/test";

import { changesPage, currentPage, writtenPage } from "./mt3-changes.ts";

it("lists every decision of the owner, as last written", () => {
  expect(writtenPage(), "run: node scripts/mt3-changes.ts").toBe(currentPage());
  expect(() => changesPage("**A decision without a line.**")).toThrow("needs a line");
});
