import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { countPutAway, projectKeysOf, sumPutAway } from "./projectShelves.logic";

const local = EnvironmentId.make("local");
const ref = (projectId: string) => ({ environmentId: local, projectId: ProjectId.make(projectId) });
const settled = (id: string, projectId: string, settledAt: string) =>
  makeThreadFixture({
    environmentId: local,
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    settledOverride: "settled",
    settledAt,
  });

it("counts what a project put away once, loaded or not, and finds what no project lists", () => {
  // The server counts a, whose row is loaded, and two more that are not.
  const threads = [
    settled("a", "shop", "2026-01-01T00:00:00.000Z"),
    settled("b", "shop", "2026-03-01T00:00:00.000Z"),
  ];
  const before = "2026-02-01T00:00:00.000Z";
  const counts = countPutAway({
    snoozed: [],
    settled: threads,
    held: threads,
    older: new Map([
      [
        local,
        {
          older: {
            before,
            beforeMs: Date.parse(before),
            counts: new Map([
              [ProjectId.make("shop"), 3],
              [ProjectId.make("gone"), 2],
            ]),
          },
        },
      ],
    ]),
    archived: new Map([
      ["local:shop", 5],
      ["local:gone", 7],
      ["local:filtered", 9],
    ]),
    inScope: (key) => key !== "local:filtered",
  });
  const shop = projectKeysOf({ memberProjectRefs: [ref("shop")] });
  expect(sumPutAway(counts, shop)).toEqual({ snoozed: 0, settled: 4, archive: 5 });
  const outside = [...counts.keys()].filter((key) => !shop.includes(key));
  expect(outside).toEqual(["local:gone"]);
  expect(sumPutAway(counts, outside)).toEqual({ snoozed: 0, settled: 2, archive: 7 });
});
