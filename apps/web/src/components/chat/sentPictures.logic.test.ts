import { expect, it } from "vite-plus/test";

import { numberedPictures, pictureNumbers } from "./sentPictures.logic";

const pictures = ["a", "b", "c", "d"].map((id) => ({ id }));

it("numbers pictures as the text names them, then the others", () => {
  const numbered = numberedPictures(pictures, ["c", "file", "a", "c"]);
  expect([...pictureNumbers(numbered)]).toEqual([
    ["c", 1],
    ["a", 2],
    ["b", 3],
    ["d", 4],
  ]);
});

it("numbers neither a picture alone nor snapshots, which keep their own look", () => {
  expect(numberedPictures(pictures.slice(0, 1), ["a"])).toEqual([]);
  const snapshot = { id: "s", source: { kind: "snap-shot" } };
  expect(numberedPictures([...pictures, snapshot], [])).toEqual([]);
});
