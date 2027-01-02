import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import type { PeerLinkBeadsKeyRequest } from "@t3tools/contracts/beadsKey";
import { assert, it } from "@effect/vitest";
import * as Toolkit from "effect/ai/Toolkit";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";

import * as BeadsKeys from "../beads/BeadsKeys.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PeerBeadsKeys from "./PeerBeadsKeys.ts";
import * as PeerLinks from "./PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "./PeerLinks.testkit.ts";

const KEY = "bookkey7d1f0c94e2b8a6xyz";
const NoTools = Toolkit.make();
const keeper = descriptorOf("environment-keeper", "Keeper", { beads: true });
const laptop = descriptorOf("environment-laptop", "Laptop", { beads: true });
const give: PeerLinkBeadsKeyRequest = {
  kind: "give",
  bookId: "garden",
  serverId: "home",
  user: "garden-plan",
  key: Redacted.make(KEY),
};

/** The keeper of a server, linked to the laptop, and each request and log line it makes. */
const makeKeeper = Effect.gen(function* () {
  const bodies: Array<string> = [];
  const logs: Array<string> = [];
  const linking = yield* Layer.build(
    layerLinkingEnvironment(
      keeper,
      undefined,
      undefined,
      ServerSettings.layerTest({ ownMachines: [keeper.environmentId, laptop.environmentId] }),
    ),
  );
  const client = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (real) =>
      HttpClient.transform(real, (effect, request) => {
        if (request.body._tag === "Uint8Array") {
          bodies.push(new TextDecoder().decode(request.body.body));
        }
        return effect;
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  const sending = yield* PeerBeadsKeys.layer.pipe(
    Layer.provide(Layer.succeedContext(linking)),
    Layer.provide(client),
    Layer.build,
  );
  const logger = Logger.make((options) => void logs.push(Logger.formatJson.log(options)));
  const { send } = Context.get(sending, BeadsKeys.BeadsKeyLinks);
  return {
    bodies,
    logs,
    links: Context.get(linking, PeerLinks.PeerLinks),
    send: (request: PeerLinkBeadsKeyRequest) =>
      send(laptop.environmentId, request).pipe(Effect.provide(Logger.layer([logger]))),
  };
});

const serveLaptop = servePeer(
  laptop,
  McpHttpServer.toolkitRegistration(NoTools, McpToolAccess.toLayer(NoTools, {})),
);

it.layer(NodeHttpServer.layerTest, { excludeTestServices: true })("PeerBeadsKeys", (it) => {
  it.effect("takes a key only from a machine it knows to be the user's own", () =>
    Effect.gen(function* () {
      const peer = yield* serveLaptop;
      const from = yield* makeKeeper;
      const ids = [keeper.environmentId, laptop.environmentId];
      yield* peer.settings.updateSettings({ ownMachines: ids });
      assert.deepStrictEqual(yield* from.send(give), { outcome: "unsent", reason: "no_link" });
      yield* linkTo(from.links, peer, "full-access");

      // A full link alone says nothing about whose machine it is.
      assert.deepStrictEqual(yield* from.send(give), {
        outcome: "refused",
        reason: "not_known_yet",
      });
      assert.deepStrictEqual(yield* Ref.get(peer.beadsKeys), []);
      const [session] = yield* peer.linkedSessions;
      peer.changes.sessions.set(keeper.environmentId, session!.sessionId);

      // Through a relay, which reads what it carries, the key never leaves.
      yield* Ref.set(peer.tunnelHostname, "127.0.0.1");
      assert.deepStrictEqual(yield* from.send(give), {
        outcome: "refused",
        reason: "relay_address",
      });
      assert.deepStrictEqual(yield* Ref.get(peer.beadsKeys), []);
      assert.notInclude(from.bodies.join("\n"), KEY);
      const data = "bm90ZXMgb2YgYWdlbnRz";
      const write = {
        kind: "write",
        bookId: "garden",
        move: "m",
        file: "manifest",
        at: 0,
      } as const;
      assert.deepStrictEqual(yield* from.send({ ...write, data }), {
        outcome: "refused",
        reason: "relay_address",
      });
      assert.notInclude(from.bodies.join("\n"), data, "a piece of the notes");
      yield* Ref.set(peer.tunnelHostname, undefined);

      assert.deepStrictEqual(yield* from.send(give), { outcome: "done" });
      const through = yield* Ref.get(peer.beadsKeys);
      assert.deepStrictEqual(
        through.map(([who, request]) => [
          who,
          request.kind === "give" && request.key !== undefined,
        ]),
        [
          [keeper.environmentId, false],
          [keeper.environmentId, true],
        ],
      );
      assert.notInclude(from.logs.join("\n"), KEY);

      // Taken off the user's list, it gets nothing any more.
      yield* peer.settings.updateSettings({ ownMachines: [laptop.environmentId] });
      const want = {
        kind: "want",
        bookId: "garden",
        serverId: "home",
        machine: keeper.environmentId,
      } as const;
      assert.deepStrictEqual(yield* from.send(want), {
        outcome: "refused",
        reason: "not_known_yet",
      });
      assert.lengthOf(yield* Ref.get(peer.beadsKeys), 2);
    }),
  );
});
