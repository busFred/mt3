import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId, SessionUpdateSectionId } from "@t3tools/contracts/sessionUpdates";
import { create } from "zustand";

interface SectionJump {
  readonly pageKey: string;
  readonly sectionId: SessionUpdateSectionId;
}

/** The section a page has to show, until it is read and has shown it. */
const useJump = create<{ readonly jump: SectionJump | null }>(() => ({ jump: null }));

const pageKeyOf = (threadRef: ScopedThreadRef, pageId: SessionUpdateId) =>
  `${scopedThreadKey(threadRef)}:${pageId}`;

export function askForSection(
  threadRef: ScopedThreadRef,
  pageId: SessionUpdateId,
  sectionId: SessionUpdateSectionId | null,
) {
  useJump.setState({
    jump: sectionId === null ? null : { pageKey: pageKeyOf(threadRef, pageId), sectionId },
  });
}

/** The section that the page was opened for, and what to call once it is in sight. */
export function useAskedSection(threadRef: ScopedThreadRef, pageId: SessionUpdateId) {
  const pageKey = pageKeyOf(threadRef, pageId);
  const jump = useJump((state) => (state.jump?.pageKey === pageKey ? state.jump : null));
  return {
    askedSection: jump?.sectionId ?? null,
    done: () => useJump.setState((state) => (state.jump === jump ? { jump: null } : state)),
  };
}
