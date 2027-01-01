import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { expect, it } from "vite-plus/test";

import {
  addColumnTab,
  closeColumnPage,
  columnTabId,
  keepColumnPage,
  openColumnPage,
  type PageColumn,
  readPageColumn,
  savedPageColumn,
  setColumnBehind,
  showColumnTab,
  shownSideChat,
  sideChatInUse,
  unusedHalf,
} from "./pageColumn.logic";

const page = (name: string) => ({ id: SessionUpdateId.make(name), name });
const sideChat = (name: string) => ({ sideChat: ThreadId.make(name) });
const show = (column: PageColumn | null) =>
  column &&
  column.pages
    .map(columnTabId)
    .map((id) =>
      [id, id === column.shownId ? "*" : "", id === column.previewId ? "~" : ""].join(""),
    )
    .join(" ");

it("opens, previews, orders and closes the pages beside a chat", () => {
  const a = openColumnPage(null, page("a"));
  const b = openColumnPage(a, page("b"), { preview: true });
  expect(show(b)).toBe("a b*~");
  const c = openColumnPage(b, page("c"), { preview: true });
  expect(show(c)).toBe("a c*~");
  expect(show(openColumnPage(c, page("a"), { preview: true }))).toBe("a* c~");
  expect(show(keepColumnPage(c, "c"))).toBe("a c*");
  const d = openColumnPage(openColumnPage(c, page("c")), page("d"));
  expect(show(d)).toBe("a c d*");
  // The place counts before the page leaves its own.
  expect(show(openColumnPage(d, page("a"), { index: 2 }))).toBe("c a* d");
  expect(show(openColumnPage(d, page("d"), { index: 0 }))).toBe("d* a c");

  expect(show(closeColumnPage(d, "a"))).toBe("c d*");
  expect(show(closeColumnPage(d, "d"))).toBe("a c*");
  expect(closeColumnPage(a, "a")).toBeNull();
  expect(openColumnPage({ ...a, isBehind: true }, page("a")).isBehind).toBeUndefined();
});

it("opens a side chat next to a page, and says which of the chat and the side chat is in use", () => {
  const preview = { preview: true };
  const a = openColumnPage(null, page("a"), preview);
  const x = openColumnPage(a, sideChat("x"), preview);
  expect(show(x)).toBe("a side-chat:x*~");
  const y = openColumnPage(x, sideChat("y"), preview);
  expect(show(y)).toBe("a side-chat:y*~");
  expect([sideChatInUse(y), shownSideChat(y)]).toEqual(["y", "y"]);
  expect([null, a, y].map(unusedHalf)).toEqual([null, null, "chat"]);

  const behind = setColumnBehind(y, true);
  expect([sideChatInUse(behind), shownSideChat(behind)]).toEqual([null, "y"]);
  expect(unusedHalf(behind)).toBe("side");
  expect(setColumnBehind(behind, true)).toBe(behind);
  expect(setColumnBehind(behind, false)).toEqual(y);
  const paged = showColumnTab(behind, "a");
  expect([show(paged), paged.isBehind, shownSideChat(paged)]).toEqual([
    "a* side-chat:y~",
    undefined,
    null,
  ]);
  expect(unusedHalf(setColumnBehind(paged, true))).toBeNull();
  expect(show(closeColumnPage(y, "side-chat:y"))).toBe("a*");
});

it("saves the pages of a column with side chats as a version without them reads them", () => {
  const pages = openColumnPage(openColumnPage(null, page("a")), page("b"));
  expect(savedPageColumn(pages)).toBe(pages);
  const column = openColumnPage(pages, sideChat("x"), { index: 1, preview: true });
  const saved = JSON.parse(JSON.stringify(savedPageColumn(column)));
  expect(readPageColumn(saved)).toEqual(column);
  // That version passes over a field it does not know, and reads the same as without one.
  const { withSideChats: _new, ...known } = saved;
  expect(known).toEqual({ ...pages, shownId: "b" });
  expect(readPageColumn(known)).toEqual(known);
});

it("saves a column with tools so that each older version reads the tabs it knows", () => {
  const file = { surfaceId: "file:a.ts" };
  const pages = openColumnPage(null, page("a"));
  const withSideChat = openColumnPage(pages, sideChat("x"));
  const column = openColumnPage(withSideChat, file);
  const saved = JSON.parse(JSON.stringify(savedPageColumn(column)));
  expect(readPageColumn(saved)).toEqual(column);
  const { withTools: _tools, ...beforeTools } = saved;
  expect(readPageColumn(beforeTools)).toEqual({ ...withSideChat, shownId: "side-chat:x" });
  const { withSideChats: _sideChats, ...beforeSideChats } = beforeTools;
  expect(readPageColumn(beforeSideChats)).toEqual(pages);
  // Only a tool: the older version has no column, and keeps the tab of the chat.
  const { withTools, ...rest } = savedPageColumn(openColumnPage(null, file)) as Record<
    string,
    unknown
  >;
  expect([rest, readPageColumn({ withTools })]).toEqual([{}, openColumnPage(null, file)]);
});

it("adds an agent's tab without taking the chat's or the shown tab's place", () => {
  const file = { surfaceId: "file:a.ts" };
  const first = addColumnTab(null, file, { preview: false, show: true });
  expect([show(first), first.isBehind]).toEqual(["tool::file:a.ts*", true]);
  const a = openColumnPage(null, page("a"));
  expect(addColumnTab(a, file, { preview: false, show: false })).toMatchObject({ shownId: "a" });
  expect(addColumnTab(a, file, { preview: false, show: true })).toMatchObject({
    shownId: "tool::file:a.ts",
    isBehind: true,
  });
});

it("leaves out a saved column it cannot read", () => {
  const column = openColumnPage(
    openColumnPage(openColumnPage(null, page("a")), sideChat("x")),
    page("b"),
  );
  expect(readPageColumn(JSON.parse(JSON.stringify(column)))).toEqual(column);
  for (const broken of [
    null,
    { ...column, pages: [] },
    { ...column, shownId: "c" },
    { ...column, previewId: "c" },
    { ...column, pages: [page("a"), page("a"), page("b")] },
  ])
    expect(readPageColumn(broken)).toBeNull();
});
