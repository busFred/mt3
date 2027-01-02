import type { BeadsBookId, BeadsVersions } from "@t3tools/contracts/beads";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import { describe, expect, it } from "vite-plus/test";

import { runUpdate, type UpdateCalls } from "./bdUpdate.logic";

const desk = EnvironmentId.make("desk");
const laptop = EnvironmentId.make("laptop");
const book = (id: string, kind: "machine" | "git" | "server") =>
  ({ id, place: { kind } }) as unknown as BookRecord;

/** Machines where every book needs the change once bd is new, and a log of what they are told. */
function setup(
  books: ReadonlyArray<BookRecord>,
  {
    turns = {},
    refuses = [],
    waits = 10,
  }: {
    readonly turns?: Record<string, number>;
    readonly refuses?: ReadonlyArray<string>;
    readonly waits?: number;
  } = {},
) {
  const log: Array<string> = [];
  const updated = new Set<string>();
  const changed = new Set<BeadsBookId>();
  const left = { ...turns };
  let waited = 0;
  const calls: UpdateCalls = {
    ask: async (machine) =>
      ({
        runningTurns: left[machine] ?? 0,
        toChange: updated.has(machine)
          ? books.map(({ id }) => id).filter((id) => !changed.has(id))
          : [],
      }) as unknown as BeadsVersions,
    install: async (machine, version) => {
      if (left[machine]) return { problem: `${machine} works` };
      if (refuses.includes(machine)) return { problem: `${machine} refuses` };
      log.push(`${machine} gets ${version}`);
      updated.add(machine);
      return null;
    },
    change: async (machine, id) => {
      log.push(`${machine} changes ${id}`);
      changed.add(id);
      return null;
    },
    wait: async () => {
      waited += 1;
      for (const machine of Object.keys(left)) left[machine] = Math.max(0, left[machine]! - 1);
      return waited <= waits;
    },
  };
  return { calls, log, left };
}

describe("runUpdate", () => {
  const input = {
    version: "2.0.0",
    outdated: [desk, laptop],
    owned: [],
    ready: [],
    changesStorage: true,
    books: [book("repo", "git"), book("shared", "server")],
  };

  it("finishes one machine before the next, and changes books on a server last", async () => {
    const { calls, log } = setup(input.books, { turns: { laptop: 2 } });
    expect(await runUpdate(calls, input)).toEqual([]);
    expect(log).toEqual([
      "desk gets 2.0.0",
      "desk changes repo",
      "laptop gets 2.0.0",
      "desk changes shared",
    ]);
  });

  it("changes nothing when the user gives up, or a machine cannot be updated by mt3", async () => {
    const busy = setup(input.books, { turns: { laptop: 99 }, waits: 2 });
    expect(await runUpdate(busy.calls, input)).toEqual([]);
    expect(busy.log).toEqual([]);

    const mac = EnvironmentId.make("mac");
    const owned = setup(input.books, { refuses: [mac] });
    expect(await runUpdate(owned.calls, { ...input, owned: [mac] })).toEqual([
      { problem: "mac refuses" },
    ]);
    expect(owned.log).toEqual([]);
  });

  it("waits again for a turn that began meanwhile, and the user can still give up", async () => {
    const { calls, log, left } = setup(input.books, { waits: 2 });
    const ask = calls.ask;
    const late: UpdateCalls = {
      ...calls,
      ask: async (machine) => {
        const answer = await ask(machine);
        if (log.length === 2) left.laptop = 99;
        return answer;
      },
    };
    expect(await runUpdate(late, input)).toEqual([]);
    expect(log).toEqual(["desk gets 2.0.0", "desk changes repo"]);
  });

  it("leaves books on a server alone when a machine that shares them was not updated", async () => {
    const { calls, log } = setup(input.books, { refuses: [laptop] });
    expect(await runUpdate(calls, input)).toEqual([{ problem: "laptop refuses" }]);
    expect(log).toEqual(["desk gets 2.0.0", "desk changes repo"]);
  });
});
