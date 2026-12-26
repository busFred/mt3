let collapse: (() => void) | null = null;

/** Closes the session list's projects and sessions from elsewhere. False while no list is there. */
export function requestCollapseSessionList(): boolean {
  collapse?.();
  return collapse !== null;
}

export function onCollapseSessionListRequested(next: () => void): () => void {
  collapse = next;
  return () => {
    if (collapse === next) collapse = null;
  };
}
