/**
 * Carries the key of a book on a server between the user's own machines, and what the keeper of a server
 * is asked to do when a book moves. `BeadsKeys` and `BeadsKeeper` have the rules.
 */
import type {
  PeerLinkBeadsKeyRequest,
  PeerLinkBeadsKeyResponse,
} from "@t3tools/contracts/beadsKey";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentHttpApi } from "@t3tools/contracts/environmentHttp";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as BeadsKeeper from "../beads/BeadsKeeper.ts";
import * as BeadsKeys from "../beads/BeadsKeys.ts";
import * as CloudLink from "../cloud/CloudLink.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as EverywhereSync from "./EverywhereSync.ts";
import * as PeerLinks from "./PeerLinks.ts";
import { isRelayed } from "./PeerSettingsSecretCopy.ts";

const BeadsKeyApi = HttpApi.make(EnvironmentHttpApi.identifier)
  .add(EnvironmentHttpApi.groups.peerLink)
  .annotateMerge(EnvironmentHttpApi.annotations);

/** Who has the key first reaches back to the machine that asks. */
const WANT_TIMEOUT = Duration.seconds(30);
/** It waits for agents to finish, or copies a whole book. */
const MOVE_TIMEOUT = Duration.minutes(15);
const timeoutOf = ({ kind }: PeerLinkBeadsKeyRequest, url: string) =>
  kind === "give"
    ? PeerLinks.probeTimeout(url)
    : kind === "hold" || kind === "copyOut" || kind === "bringIn"
      ? MOVE_TIMEOUT
      : WANT_TIMEOUT;

export class PeerBeadsKeyReceiver extends Context.Service<
  PeerBeadsKeyReceiver,
  {
    readonly receive: (
      caller: EnvironmentAuth.McpClientSession,
      request: PeerLinkBeadsKeyRequest,
      headers: Headers.Headers,
    ) => Effect.Effect<PeerLinkBeadsKeyResponse>;
  }
>()("t3/peer/PeerBeadsKeys/PeerBeadsKeyReceiver") {}

export const layerReceiver = Layer.effect(
  PeerBeadsKeyReceiver,
  Effect.gen(function* () {
    const keys = yield* BeadsKeys.BeadsKeys;
    const keeper = yield* BeadsKeeper.BeadsKeeper;
    const cloudLink = yield* CloudLink.CloudLink;
    const { told } = yield* EverywhereSync.EverywhereChanges;
    const context = yield* Effect.context<
      EverywhereSync.EverywhereChanges | ServerSettings.ServerSettingsService
    >();
    return PeerBeadsKeyReceiver.of({
      receive: Effect.fn("PeerBeadsKeyReceiver.receive")(
        function* (caller, request, headers) {
          if (!(yield* EverywhereSync.isFullLink(caller))) {
            return { outcome: "refused", reason: "not_own_machine" } as const;
          }
          const from = yield* EverywhereSync.ownerOf(caller.sessionId);
          if (from === undefined) {
            // Whoever it says it is, this side finds out by asking its own machines.
            yield* told;
            return { outcome: "refused", reason: "not_known_yet" } as const;
          }
          // Its answer has no key. Those to all others can have notes.
          if (request.kind !== "want" && (yield* isRelayed(cloudLink, headers))) {
            return { outcome: "refused", reason: "relay_address" } as const;
          }
          return yield* request.kind === "want" || request.kind === "give"
            ? keys.receive(from, request)
            : keeper.receive(from, request);
        },
        Effect.provideContext(context),
        // No cause: a failed step could carry the request.
        Effect.catchCause(() =>
          Effect.logError("The key of a book that a linked machine sent or wanted was lost").pipe(
            Effect.as({ outcome: "refused", reason: "failed" } as const),
          ),
        ),
      ),
    });
  }),
);

/** The sending side. */
export const layer = Layer.effect(
  BeadsKeys.BeadsKeyLinks,
  Effect.gen(function* () {
    const links = yield* PeerLinks.PeerLinks;
    const settings = yield* ServerSettings.ServerSettingsService;
    const httpClient = yield* HttpClient.HttpClient;
    // Only the address that answered as the peer may receive the token and the key.
    const peerHttpClient = HttpClient.transform(httpClient, (response) =>
      Effect.provideService(response, FetchHttpClient.RequestInit, { redirect: "manual" }),
    );

    /** No cause is logged or returned, and defects are caught too: one can carry the key. */
    const post = (
      peer: PeerLinks.ResolvedPeerLink,
      payload: PeerLinkBeadsKeyRequest,
    ): Effect.Effect<BeadsKeys.KeySent> =>
      HttpApiClient.make(BeadsKeyApi, { baseUrl: peer.url }).pipe(
        Effect.provideService(HttpClient.HttpClient, peerHttpClient),
        Effect.flatMap((api) =>
          api.peerLink.beadsKey({ headers: { authorization: `Bearer ${peer.token}` }, payload }),
        ),
        Effect.timeout(timeoutOf(payload, peer.url)),
        Effect.catchCause(() =>
          Effect.succeed({ outcome: "unsent", reason: "unreachable" } as const),
        ),
      );

    const machines = Effect.gen(function* () {
      if (links.disabled !== undefined) return [];
      const own = yield* EverywhereSync.readOwnMachines.pipe(
        Effect.provideService(ServerSettings.ServerSettingsService, settings),
      );
      return (yield* links.names)
        .filter((link) => link.access === "full-access" && own.includes(link.environmentId))
        .map(({ environmentId }) => environmentId);
    }).pipe(Effect.orElseSucceed((): Array<EnvironmentId> => []));

    const send: (typeof BeadsKeys.BeadsKeyLinks.Service)["send"] = Effect.fn("PeerBeadsKeys.send")(
      function* (machine, request) {
        if (!(yield* machines).includes(machine)) return { outcome: "unsent", reason: "no_link" };
        // Each address that the peer says goes through a relay is skipped, so a direct one is used.
        const relayed: Array<string> = [];
        for (;;) {
          const resolved = yield* Effect.result(links.resolve(machine, { skip: relayed }));
          if (Result.isFailure(resolved)) {
            return relayed.length > 0
              ? { outcome: "refused", reason: "relay_address" }
              : { outcome: "unsent", reason: "unreachable" };
          }
          const peer = resolved.success;
          if (peer.capabilities.beads !== true) return { outcome: "unsent", reason: "too_old" };
          if (request.kind === "want") return yield* post(peer, request);
          // A key or a note leaves only once the way is known to be safe.
          const hasContent = request.kind === "give" || request.kind === "write";
          const { key: _key, data: _data, ...check } = { key: null, data: null, ...request };
          const checked = yield* post(peer, hasContent ? (check as typeof request) : request);
          if (checked.reason === "relay_address") {
            relayed.push(peer.url);
            continue;
          }
          return hasContent && checked.outcome === "ready" ? yield* post(peer, request) : checked;
        }
      },
    );

    return { machines, send };
  }),
);
