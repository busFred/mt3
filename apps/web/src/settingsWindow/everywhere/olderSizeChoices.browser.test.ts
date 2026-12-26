import { expect, it } from "vite-plus/test";

import { getClientSettings } from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";

import { everywhereEntriesAtom, startEverywhereSettings } from "./everywhereStore";

it("keeps a font size of 16 that was chosen before the app noted choices", async () => {
  const chosen = { value: 16, base: 16, setAt: "2026-12-25T12:00:00.000Z" };
  localStorage.setItem(
    "t3code:everywhere:v1",
    JSON.stringify({
      entries: { "client.fontSizeInterface": chosen },
      madeHere: {},
      isNew: false,
    }),
  );
  await startEverywhereSettings(Promise.resolve());
  const { fontSizeInterfaceChosen, fontSizePromptChosen } = getClientSettings();
  expect([fontSizeInterfaceChosen, fontSizePromptChosen]).toEqual([true, null]);
  // The user's other machines hear of it, and the size stays as an older version reads it.
  const entries = appAtomRegistry.get(everywhereEntriesAtom);
  expect(entries["client.fontSizeInterfaceChosen"]?.value).toBe(true);
  expect(entries["client.fontSizeInterface"]).toEqual(chosen);
});
