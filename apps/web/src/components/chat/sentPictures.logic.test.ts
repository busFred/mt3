import { expect, it } from "vite-plus/test";

import { smallPictures, pictureNumbers } from "./sentPictures.logic";

const pictures = ["a", "b", "c", "d"].map((id) => ({ id }));

it("numbers pictures as the text names them, then the others", () => {
  const numbered = smallPictures(pictures, ["c", "file", "a", "c"]);
  expect([...pictureNumbers(numbered)]).toEqual([
    ["c", 1],
    ["a", 2],
    ["b", 3],
    ["d", 4],
  ]);
});

it("shows a picture alone as small, without a number, and leaves only a snapshot its own look", () => {
  const alone = smallPictures(pictures.slice(0, 1), []);
  expect(alone).toHaveLength(1);
  expect(pictureNumbers(alone).size).toBe(0);
  const snapshot = { id: "s", source: { kind: "snap-shot" } };
  expect(smallPictures([snapshot, ...pictures], [])).toEqual(pictures);
});
