import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import type { ListLink } from "../listTabs";
import type { loadedVscodeLayout } from "../vscodeLayout";

/** What the address of a list shows while lists are tabs: it leads there, and Back does not return. */
export function ListTabRedirect({
  layout,
  ...link
}: ListLink & { readonly layout: NonNullable<ReturnType<typeof loadedVscodeLayout>> }) {
  const router = useRouter();
  const open = useEffectEvent(async () => {
    await router.navigate({ to: "/", replace: true });
    await layout.openListTab(link);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns the address the app was opened with into a tab once
  useEffect(() => void open(), []);
  return null;
}
