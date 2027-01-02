import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { useUpdatePageMenu } from "../updatePage/useUpdatePageMenu";

/** The name of the page and of its tab. */
export const useStatusPageName = () =>
  useGT()({ context: "page that shows who works on what" })`Status`;

/** What a right-click on a way to the page offers. */
export function useStatusPageMenu(threadRef: ScopedThreadRef) {
  const name = useStatusPageName();
  const { openMenu } = useUpdatePageMenu(threadRef);
  return (event: MouseEvent, id: SessionUpdateId) => openMenu(event, { id, name });
}
