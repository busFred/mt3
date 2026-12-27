import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { quickDraftTimes, resolveDraftTime } from "./draftTime";

afterEach(() => vi.unstubAllEnvs());

describe("a draft's time across a clock change", () => {
  it("refuses the hour the clock skips and keeps tomorrow at 09:00", () => {
    vi.stubEnv("TZ", "America/New_York");
    const now = new Date("2027-03-13T21:30:00-05:00");
    expect(resolveDraftTime("2027-03-14 02:30", now)).toEqual({
      problem: "skipped",
    });
    expect(quickDraftTimes(now).tomorrow.toISOString()).toBe("2027-03-14T13:00:00.000Z");
  });

  it("takes the second 01:30 once the first has passed", () => {
    vi.stubEnv("TZ", "America/New_York");
    const wanted = "2027-11-07 01:30";
    expect(resolveDraftTime(wanted, new Date("2027-11-07T00:30:00-04:00"))).toEqual({
      sendAt: "2027-11-07T05:30:00.000Z",
    });
    expect(resolveDraftTime(wanted, new Date("2027-11-07T01:45:00-04:00"))).toEqual({
      sendAt: "2027-11-07T06:30:00.000Z",
    });
    expect(resolveDraftTime(wanted, new Date("2027-11-07T03:00:00-05:00"))).toEqual({
      problem: "past",
    });
  });
});
