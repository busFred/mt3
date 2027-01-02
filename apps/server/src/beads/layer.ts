import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as BdCli from "./BdCli.ts";
import * as Beads from "./Beads.ts";
import * as BeadsAuthors from "./BeadsAuthors.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsConflicts from "./BeadsConflicts.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsKeeper from "./BeadsKeeper.ts";
import * as BeadsKeys from "./BeadsKeys.ts";
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsSecrets from "./BeadsSecrets.ts";
import * as BeadsServers from "./BeadsServers.ts";
import * as BeadsTold from "./BeadsTold.ts";
import * as BeadsUpdates from "./BeadsUpdates.ts";
import * as Dolt from "./Dolt.ts";
import * as DoltServer from "./DoltServer.ts";
import * as BeadsWork from "./BeadsWork.ts";

export const layer = Beads.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      BeadsMove.layer,
      BeadsConflicts.layer,
      BeadsUpdates.layer,
      BeadsTold.layer,
      BeadsWork.layer,
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(BeadsGit.layer, BeadsServers.layer, BeadsAuthors.layer)),
  Layer.provideMerge(BeadsKeeper.layer),
  Layer.provideMerge(Layer.mergeAll(BeadsKeys.layer, DoltServer.layer)),
  Layer.provideMerge(BeadsBooks.layer),
  Layer.provideMerge(Dolt.layer.pipe(Layer.provide(FetchHttpClient.layer))),
  Layer.provideMerge(
    BeadsSecrets.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(NodeCrypto.layerSecureRandom),
    ),
  ),
  Layer.provideMerge(BdCli.layer),
);
