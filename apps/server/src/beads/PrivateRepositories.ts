/** Notes of agents go only into repositories that their host says are private. */
import { BeadsError } from "@t3tools/contracts/beads";
import {
  type SourceControlFailureReason,
  type SourceControlProviderError,
  SourceControlProviderKind,
} from "@t3tools/contracts/sourceControl";
import { cloneUrlForProtocol } from "@t3tools/shared/cloneUrl";
import * as SourceControlProvider from "@t3tools/source-control-core/server/SourceControlProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { sourceControlDefinitions } from "../sourceControl/sourceControlDefinitions.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";

export class PrivateRepositories extends Context.Service<
  PrivateRepositories,
  {
    /** Asks the host now. Fails for one that is not private, and where nobody can be asked. */
    readonly check: (url: string) => Effect.Effect<void, BeadsError>;
    /** Makes a private one with the Git account this machine is signed in to. */
    readonly make: (name: string) => Effect.Effect<string, BeadsError>;
  }
>()("t3/beads/PrivateRepositories") {}

/** Those that make one from a name alone, in the account's own space, and say whether it is private. */
const MAKERS = ["github", "gitlab"].map((kind) => SourceControlProviderKind.make(kind));

const REASONS: Partial<Record<SourceControlFailureReason, string>> = {
  "missing-tool": " This machine has no sign-in there.",
  unauthenticated: " This machine is not signed in there.",
  forbidden: " The account of this machine may not look at it.",
  "not-found": " The host does not show it to the account of this machine.",
  "rate-limited": " The host takes no more questions for a while.",
  unreachable: " The host did not answer.",
};
/** Never the host's own text, which could hold anything. */
const reasonOf = ({ reason, cause }: SourceControlProviderError) => {
  const detail = SourceControlProvider.userFacingSourceControlDetail(cause);
  return detail === undefined ? ((reason && REASONS[reason]) ?? "") : ` ${detail}`;
};

const make = Effect.gen(function* () {
  const registry = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const { cwd } = yield* ServerConfig.ServerConfig;

  const cannotAsk = (why: string) =>
    new BeadsError({
      failure: "not_private",
      message: `mt3 cannot ask whether the repository is private, so nothing is sent.${why}`,
    });

  return PrivateRepositories.of({
    check: Effect.fn("PrivateRepositories.check")(function* (url) {
      const provider = sourceControlDefinitions.recognizeRemote(url);
      if (provider === null) return yield* cannotAsk(" It is not at a Git host that mt3 knows.");
      const context = { provider, remoteName: "origin", remoteUrl: url };
      const { isPrivate } = yield* registry.resolveHandle({ cwd, context }).pipe(
        Effect.flatMap((handle) =>
          handle.provider.getRepositoryCloneUrls({
            cwd,
            repository: cloneUrlForProtocol(url, "https") ?? url,
            context: handle.context ?? context,
          }),
        ),
        Effect.mapError((error) => cannotAsk(reasonOf(error))),
      );
      if (isPrivate === undefined) return yield* cannotAsk(" Its host does not say.");
      if (!isPrivate) {
        return yield* new BeadsError({
          failure: "not_private",
          message: "The repository is not private, so nothing is sent. Make it private first.",
        });
      }
    }),
    make: Effect.fn("PrivateRepositories.make")(function* (name) {
      const signedIn = (yield* registry.discover).filter(
        ({ auth }) => auth.status === "authenticated",
      );
      const kind = MAKERS.find((maker) => signedIn.some((host) => host.kind === maker));
      if (kind === undefined) {
        return yield* new BeadsError({
          failure: "failed",
          message:
            "This machine is not signed in to GitHub or GitLab. Sign in, or make a private repository yourself and choose it.",
        });
      }
      const { url } = yield* registry.get(kind).pipe(
        Effect.flatMap((provider) =>
          provider.createRepository({ cwd, repository: name, visibility: "private" }),
        ),
        Effect.mapError(
          (error) =>
            new BeadsError({
              failure: "failed",
              message: `The repository ${name} could not be made.${reasonOf(error) || " There may be one of that name already."}`,
            }),
        ),
      );
      return url;
    }),
  });
});

export const layer = Layer.effect(PrivateRepositories, make);
