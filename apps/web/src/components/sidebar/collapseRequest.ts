let fold: ((open: boolean) => void) | null = null;

/** Closes the session list's projects and sessions from elsewhere. False while no list is there. */
export function requestCollapseSessionList(): boolean {
  fold?.(false);
  return fold !== null;
}

/** Opens them again. */
export function requestExpandSessionList(): boolean {
  fold?.(true);
  return fold !== null;
}

export function onSessionListFoldRequested(next: (open: boolean) => void): () => void {
  fold = next;
  return () => {
    if (fold === next) fold = null;
  };
}
