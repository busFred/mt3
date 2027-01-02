import * as Layer from "effect/Layer";

import * as BdCli from "./BdCli.ts";
import * as Beads from "./Beads.ts";
import * as BeadsAuthors from "./BeadsAuthors.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsConflicts from "./BeadsConflicts.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsMove from "./BeadsMove.ts";
import * as BeadsServers from "./BeadsServers.ts";
import * as BeadsTold from "./BeadsTold.ts";
import * as BeadsUpdates from "./BeadsUpdates.ts";

export const layer = Beads.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(BeadsMove.layer, BeadsConflicts.layer, BeadsUpdates.layer, BeadsTold.layer),
  ),
  Layer.provideMerge(Layer.mergeAll(BeadsGit.layer, BeadsServers.layer, BeadsAuthors.layer)),
  Layer.provideMerge(BeadsBooks.layer),
  Layer.provideMerge(BdCli.layer),
);
