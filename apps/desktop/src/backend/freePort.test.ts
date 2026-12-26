import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { isPortFree } from "./freePort.ts";

const interfaces = {
  lan: [{ address: "192.168.1.5", family: "IPv4" as const, internal: false }],
  loopback: [{ address: "127.0.0.1", family: "IPv4" as const, internal: true }],
};

/** What is listened on, and whether the port counts as free while `usedOn` has a program on it. */
const probe = (platform: NodeJS.Platform, usedOn?: string) => {
  const listened: Array<string> = [];
  const net = {
    canListenOnHost: (_port: number, host: string) =>
      Effect.sync(() => {
        listened.push(host);
        return host !== usedOn;
      }),
    hasListenerOnHost: (_port: number, host: string) => Effect.succeed(host === usedOn),
    isPortAvailableOnLoopback: () => Effect.succeed(usedOn !== "127.0.0.1"),
  };
  return Effect.map(
    isPortFree(net, 3773, platform, () => interfaces),
    (isFree) => ({
      isFree,
      listened,
    }),
  );
};

it.effect("asks Windows' firewall nothing to find a free port, and still sees one in use", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* probe("win32"), { isFree: true, listened: [] });
    for (const host of ["127.0.0.1", "192.168.1.5"]) {
      assert.isFalse((yield* probe("win32", host)).isFree, host);
    }
    assert.deepStrictEqual(yield* probe("linux"), {
      isFree: true,
      listened: ["127.0.0.1", "0.0.0.0", "::"],
    });
    assert.isFalse((yield* probe("linux", "::")).isFree);
  }),
);
