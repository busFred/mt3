import type { SessionUpdateMark } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";

import { Badge } from "../ui/badge";

/** Says that the owner has not seen a page, or a part of it, as it is now. */
export function UpdateMark({ mark }: { readonly mark: SessionUpdateMark }) {
  const gt = useGT();
  return (
    <Badge variant="outline">
      {mark === "new"
        ? gt({ context: "tag of a page or section the user has not opened yet" })`new`
        : gt({ context: "tag of a page or section that changed since the user saw it" })`changed`}
    </Badge>
  );
}
