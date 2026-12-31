import { expect, it } from "vite-plus/test";

import { readOwnSound, readOwnSoundFile, saveOwnSound } from "./ownNotificationSound";

const bytes = (value: number) => new Uint8Array([value]).buffer;
const fileOf = async (kind: "input" | "completion") => {
  const own = readOwnSound(kind);
  const data = own && (await readOwnSoundFile(own.id));
  return own && data ? [own.name, new Uint8Array(data)[0]] : null;
};

it("keeps the file of older versions for both kinds until each has its own", async () => {
  await saveOwnSound("input", "old.mp3", bytes(1));
  const old = readOwnSound("input")!;
  localStorage.clear();
  localStorage.setItem("t3code:own-notification-sound:v1", JSON.stringify(old));
  expect([await fileOf("input"), await fileOf("completion")]).toEqual([
    ["old.mp3", 1],
    ["old.mp3", 1],
  ]);

  await saveOwnSound("completion", "done.mp3", bytes(2));
  expect([await fileOf("input"), await fileOf("completion")]).toEqual([
    ["old.mp3", 1],
    ["done.mp3", 2],
  ]);

  await saveOwnSound("input", "ask.mp3", bytes(3));
  expect([await fileOf("input"), await fileOf("completion")]).toEqual([
    ["ask.mp3", 3],
    ["done.mp3", 2],
  ]);
  expect(await readOwnSoundFile(old.id)).toBeUndefined();
});
