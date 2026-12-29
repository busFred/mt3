import { describe, expect, it } from "vite-plus/test";

import { showsAppName, withAppName } from "./app-name.ts";

describe("withAppName", () => {
  it("renames the app in a text", () => {
    expect(withAppName("Update T3 Code on a T3 Code server")).toBe("Update mt3 on an mt3 server");
  });

  it.each([
    "[T3 Code: 3 queued messages from T3 Code and other agents, not the user, sent together by T3 Code, oldest first.]",
    'Revoke "T3 Code · laptop"',
    "T3 Code (Beta).exe",
    String.raw`/T3 Code \((Alpha|Dev)\)/`,
    "/opt/T3 Code/t3code",
    "T3 Code.AppImage",
    "T3 Code for phones",
    "Upstream T3 Code v1 is out",
  ])("keeps what other programs read and what is upstream's: %s", (text) => {
    expect(withAppName(text)).toBe(text);
  });
});

describe("showsAppName", () => {
  it("leaves the texts that the server, agents and phone apps share", () => {
    expect(showsAppName("/r/apps/web/src/a.tsx?v=1")).toBe(true);
    expect(showsAppName("C:\\r\\apps\\desktop\\src\\a.ts")).toBe(true);
    expect(showsAppName("/r/packages/shared/src/agentText.ts")).toBe(false);
    expect(showsAppName("/r/apps/server/src/a.ts")).toBe(false);
  });
});
