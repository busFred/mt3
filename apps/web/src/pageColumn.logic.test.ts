import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { expect, it } from "vite-plus/test";

import {
  closeColumnPage,
  keepColumnPage,
  openColumnPage,
  type PageColumn,
  readPageColumn,
} from "./pageColumn.logic";

const page = (name: string) => ({ id: SessionUpdateId.make(name), name });
const show = (column: PageColumn | null) =>
  column &&
  column.pages
    .map(({ id }) =>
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

it("leaves out a saved column it cannot read", () => {
  const column = openColumnPage(openColumnPage(null, page("a")), page("b"));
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
