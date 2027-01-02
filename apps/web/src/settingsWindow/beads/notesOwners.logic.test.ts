import { expect, it } from "vite-plus/test";

import { isGroupGone } from "./notesOwners.logic";

const shown = (...ids: ReadonlyArray<string>) => new Set(ids);
const spring = { id: "spring", name: "Spring work" };

it("calls a group gone only once every machine says that no session is in it", () => {
  expect(isGroupGone("spring", shown(), [[], []])).toBe(true);
  // Archived and older sessions are in no list of the app; their machine names the group.
  expect(isGroupGone("spring", shown(), [[], [spring]])).toBe(false);
  // Off, still loading, or too old to say so.
  expect(isGroupGone("spring", shown(), [[], null])).toBe(false);
  // Before the first machine is known.
  expect(isGroupGone("spring", shown(), [])).toBe(false);
  // A session that joined since the machine answered.
  expect(isGroupGone("spring", shown("spring"), [[]])).toBe(false);
});
