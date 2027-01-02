import type { BeadsSend } from "@t3tools/contracts/beads";
import { useGT } from "gt-react";

import type { SelectOption } from "../ui/controls";

/** When a book in a repository is sent and fetched. */
export function useSendOptions(): ReadonlyArray<SelectOption<BeadsSend>> {
  const gt = useGT();
  return [
    { value: "turn", label: gt`After each turn` },
    { value: "tenMinutes", label: gt`Every 10 mins` },
    { value: "hand", label: gt`When I press Send` },
  ];
}
