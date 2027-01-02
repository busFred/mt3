import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { SourceControlProviderError } from "@t3tools/contracts/sourceControl";
import type * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

type Provider = SourceControlProvider.SourceControlProvider["Service"];
const kind = sourceControlDefinitions.recognizeRemote("https://github.com/me/notes")!.kind;
const urls = {
  nameWithOwner: "me/notes",
  url: "https://github.com/me/notes",
  sshUrl: "git@github.com:me/notes.git",
};
const offline = (cwd: string) =>
  new SourceControlProviderError({
    provider: kind,
    operation: "getRepositoryCloneUrls",
    cwd,
    reason: "unreachable",
    detail: "token=abc",
  });

const layerAnswering = (answer: Provider["getRepositoryCloneUrls"]) => {
  const unused = () => Effect.die("not asked here");
  const provider: Provider = {
    kind,
    listChangeRequests: unused,
    getChangeRequest: unused,
    createChangeRequest: unused,
    getRepositoryCloneUrls: answer,
    createRepository: unused,
    getDefaultBranch: unused,
    checkoutChangeRequest: unused,
  };
  return PrivateRepositories.layer.pipe(
    Layer.provide(
      Layer.succeed(SourceControlProviderRegistry.SourceControlProviderRegistry, {
        resolveLink: () => Effect.undefined,
        get: () => Effect.succeed(provider),
        resolveHandle: () => Effect.succeed({ provider, context: null }),
        resolve: () => Effect.succeed(provider),
        discover: Effect.succeed([]),
      }),
    ),
    Layer.provide(ServerConfig.ServerConfig.layerTest("/tmp", { prefix: "beads-private-" })),
  );
};

it.layer(NodeServices.layer)("PrivateRepositories", (it) => {
  it.effect.each<readonly [string, string, Provider["getRepositoryCloneUrls"], boolean]>([
    ["a private one", urls.sshUrl, () => Effect.succeed({ ...urls, isPrivate: true }), true],
    ["a public one", urls.url, () => Effect.succeed({ ...urls, isPrivate: false }), false],
    ["one whose host does not say", urls.url, () => Effect.succeed(urls), false],
    ["a host that does not answer", urls.url, ({ cwd }) => Effect.fail(offline(cwd)), false],
  ])("sends only after a clear yes: %s", ([, url, answer, isAllowed]) =>
    Effect.gen(function* () {
      const repositories = yield* PrivateRepositories.PrivateRepositories;
      const said = yield* Effect.result(repositories.check(url));
      assert.strictEqual(said._tag === "Success", isAllowed);
      if (said._tag === "Failure") {
        assert.strictEqual(said.failure.failure, "not_private");
        assert.notInclude(said.failure.message, "abc");
      }
    }).pipe(Effect.provide(layerAnswering(answer))),
  );
});
