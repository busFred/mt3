import * as NodeOS from "node:os";

import type { NetServiceShape } from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";

import type { NetworkInterfaces } from "./DesktopNetworkInterfaces.ts";

const LISTEN_HOSTS = ["127.0.0.1", "0.0.0.0", "::"];

type PortProbe = Pick<
  NetServiceShape,
  "canListenOnHost" | "hasListenerOnHost" | "isPortAvailableOnLoopback"
>;

/**
 * Whether no other program uses the port. Windows asks the user about its firewall as soon as a
 * program listens beyond this computer, even for a moment, so there the port is only called.
 */
export const isPortFree = Effect.fn("desktop.isPortFree")(function* (
  net: PortProbe,
  port: number,
  platform: NodeJS.Platform,
  readInterfaces: () => NetworkInterfaces = NodeOS.networkInterfaces,
) {
  if (platform !== "win32") {
    for (const host of LISTEN_HOSTS) {
      if (!(yield* net.canListenOnHost(port, host))) return false;
    }
    return true;
  }
  if (!(yield* net.isPortAvailableOnLoopback(port))) return false;
  const own = Object.values(readInterfaces()).flatMap((addresses) =>
    (addresses ?? []).flatMap(({ address, family, internal }) =>
      // A link-local IPv6 address needs its network's number to be called.
      internal || (family === "IPv6" && /^fe80:/i.test(address)) ? [] : [address],
    ),
  );
  const isUsed = yield* Effect.forEach(own, (host) => net.hasListenerOnHost(port, host), {
    concurrency: "unbounded",
  });
  return !isUsed.includes(true);
});
