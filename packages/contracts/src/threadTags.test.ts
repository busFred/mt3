import { expect, it } from "vite-plus/test";

import { longWaitTagChanges, threadLongWaitOf } from "./threadTags.ts";

it("keeps one limit for a long wait, and none follows the setting", () => {
  const tags = ["section:work", "long-wait:5"];
  expect(threadLongWaitOf(tags)).toBe(5);
  expect(threadLongWaitOf(["long-wait:never"])).toBe("never");
  expect(threadLongWaitOf(["long-wait:soon"])).toBeNull();
  expect(threadLongWaitOf(["section:work"])).toBeNull();
  expect(longWaitTagChanges(tags, 60)).toEqual([
    { tag: "long-wait:60", tagged: true },
    { tag: "long-wait:5", tagged: false },
  ]);
  expect(longWaitTagChanges(tags, null)).toEqual([{ tag: "long-wait:5", tagged: false }]);
});
