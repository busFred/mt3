import type { SkillSyncState } from "@t3tools/contracts/skillSync";
import { expect, it } from "vite-plus/test";

import { type MachineCalls, runMachineRound } from "./machineRound";

/** A machine that lacks the wanted commit, and what it was asked. */
function machine() {
  const asked: Array<string> = [];
  let needsPack = true;
  const state = (): SkillSyncState => ({
    about: "",
    head: null,
    needsPack,
    error: null,
    copies: [],
    asks: [],
  });
  const calls: MachineCalls = {
    state: () => {
      asked.push("state");
      return Promise.resolve({ value: state() });
    },
    apply: (pack) => {
      asked.push(pack === undefined ? "apply" : "apply with pack");
      needsPack &&= pack === undefined;
      return Promise.resolve({ value: { state: state(), hasChanged: !needsPack } });
    },
  };
  return { asked, calls };
}

it("changes nothing while it may only look, and brings the pack only where it is missing", async () => {
  const readPack = async () => ({ value: { data: "" } });
  const looked = machine();
  await runMachineRound({ readPack, calls: looked.calls, applies: false });
  expect(looked.asked).toEqual(["state"]);

  const { asked, calls } = machine();
  const first = await runMachineRound({ readPack, calls, applies: true });
  expect(first).toMatchObject({ error: null, hasChanged: true });
  await runMachineRound({ readPack, calls, applies: true });
  expect(asked).toEqual(["apply", "apply with pack", "apply"]);
});
