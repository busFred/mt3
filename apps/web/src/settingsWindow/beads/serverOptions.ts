import type { BeadsServerCopies, BeadsServerReach } from "@t3tools/contracts/beads";
import { useGT } from "gt-react";

import type { SelectOption } from "../ui/controls";

export function useReachOptions(): ReadonlyArray<SelectOption<BeadsServerReach>> {
  const gt = useGT();
  return [
    { value: "network", label: gt`My private network` },
    { value: "machine", label: gt`Only its own machine` },
  ];
}

export function useCopyOptions(): ReadonlyArray<SelectOption<BeadsServerCopies>> {
  const gt = useGT();
  return [
    { value: "none", label: gt`None` },
    { value: "daily", label: gt`Every day` },
    { value: "weekly", label: gt`Every week` },
  ];
}

/** Null for what is no port. One mt3 runs itself may not take those below 1024. */
export function readPort(text: string, lowest: number): number | null {
  const port = Number(text.trim());
  return /^\d{1,5}$/.test(text.trim()) && port >= lowest && port <= 65_535 ? port : null;
}
export const LOWEST_OWN_PORT = 1024;
