import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { NOTHING_WATCHED, stepOfflineWatch } from "./offlineMachines.logic";

const MINUTE = 60_000;
type Moment = readonly [
  minute: number,
  connected: string,
  event?: "no network" | "woke" | "laptop disconnected by the user",
];

/** What the bell says at each moment, for the machines server, laptop and mini. */
function follow(moments: ReadonlyArray<Moment>) {
  let watch = NOTHING_WATCHED;
  return moments.map(([minute, connected, event]) => {
    const next = stepOfflineWatch(watch, {
      machines: ["server", "laptop", "mini"]
        .filter((name) => !(name === "laptop" && event === "laptop disconnected by the user"))
        .map((name) => ({
          environmentId: EnvironmentId.make(name),
          label: name,
          isConnected: connected.split(" ").includes(name),
        })),
      hasNetwork: event !== "no network",
      justWoke: event === "woke",
      now: minute * MINUTE,
    });
    watch = next.watch;
    return [
      ...next.notices.map(({ machines }) => `${machines.map(({ label }) => label).join("+")} off`),
      ...next.back.map(({ label }) => `${label} back`),
    ].join(", ");
  });
}

describe("offline machine notices", () => {
  it.each<{ name: string; moments: ReadonlyArray<Moment>; says: ReadonlyArray<string> }>([
    {
      name: "after two minutes, until the machine is back",
      moments: [
        [0, "server laptop"],
        [1, "server"],
        [2.9, "server"],
        [3, "server"],
        [9, "server laptop"],
        [10, "server"],
        [11, "server laptop"],
      ],
      says: ["", "", "", "laptop off", "laptop back", "", ""],
    },
    {
      name: "not for a machine that was never connected or that the user disconnected",
      moments: [
        [0, "server laptop"],
        [1, "server"],
        [2, "server", "laptop disconnected by the user"],
        [9, "server"],
      ],
      says: ["", "", "", ""],
    },
    {
      name: "once for all when this computer lost its network, and anew when that is back",
      moments: [
        [0, "server laptop"],
        [1, "server", "no network"],
        [4, "server", "no network"],
        [5, "", "no network"],
        [7, "", "no network"],
        [8, ""],
        [9, "server"],
        [10, "server"],
      ],
      says: ["", "", "", "", "server+laptop off", "", "server back", "laptop off"],
    },
    {
      name: "once for all that went at the same time",
      moments: [
        [0, "server laptop"],
        [1, "server"],
        [1.5, ""],
        [3, ""],
        [3.5, ""],
        [4, "laptop"],
      ],
      says: ["", "", "", "", "server+laptop off", "server off, laptop back"],
    },
    {
      name: "two minutes after this computer woke",
      moments: [
        [0, "server laptop"],
        [1, "server"],
        [60, "server", "woke"],
        [61, "server"],
        [62, "server"],
      ],
      says: ["", "", "", "", "laptop off"],
    },
  ])("$name", ({ moments, says }) => expect(follow(moments)).toEqual(says));
});
