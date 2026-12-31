import type {
  SessionDraft,
  SessionDraftOpenResult,
  SessionDraftSetTimeInput,
  SessionDraftSetTimeResult,
} from "@t3tools/contracts/sessionDrafts";

/*
 * A draft's text goes into a box only right after the server confirmed that this opening is still
 * the last change to the draft. Its time goes back only if the server still names the opening that
 * took it and the text went into no box. A time never goes away without a message.
 */

/** `lost`: no answer came, so the server may have done it. `offline`: it was never asked. */
type DraftProblem = "changed" | "lost" | "offline" | "failed";

export type DraftAnswer<A> =
  | { readonly problem: null; readonly value: A }
  | { readonly problem: DraftProblem; readonly error: unknown };

/** A time that is off its draft while the text is in no box yet. */
export interface TakenTimeNote {
  readonly claim: string;
  readonly sendAt: string;
}

export interface LostDraftTime {
  /** `gone`: the draft is not on the list any more. `unsure`: the server could not say. */
  readonly kind: "lost" | "gone" | "unsure";
  readonly sendAt: string;
  readonly error?: unknown;
}

/** One draft, as one computer sees it. */
export interface DraftHost {
  readonly open: () => Promise<DraftAnswer<SessionDraftOpenResult>>;
  readonly setTime: (
    input: Pick<SessionDraftSetTimeInput, "revision" | "sendAt" | "claim">,
  ) => Promise<DraftAnswer<SessionDraftSetTimeResult>>;
  readonly readNote: () => TakenTimeNote | null;
  /** False when a restart would lose it. */
  readonly writeNote: (note: TakenTimeNote) => boolean;
  readonly dropNote: () => void;
  /** Opening makes fresh uploads of the files. */
  readonly releaseFiles: (opened: SessionDraftOpenResult) => void;
  readonly tell: (lost: LostDraftTime) => void;
  readonly now: () => number;
}

function tellLost(host: DraftHost, kind: LostDraftTime["kind"], error?: unknown) {
  const note = host.readNote();
  if (note === null) return;
  host.dropNote();
  host.tell({ kind, sendAt: note.sendAt, ...(error === undefined ? {} : { error }) });
}

const isUnreachable = (problem: DraftProblem) => problem === "lost" || problem === "offline";

/** `revision` is the one the server gave the opening that took the time. */
async function giveTimeBack(host: DraftHost, revision: number): Promise<boolean> {
  const note = host.readNote();
  if (note === null) return true;
  // It would go out at once.
  if (Date.parse(note.sendAt) <= host.now()) {
    tellLost(host, "lost");
    return true;
  }
  const given = await host.setTime({ revision, sendAt: note.sendAt });
  if (given.problem === null) {
    host.dropNote();
    return true;
  }
  if (isUnreachable(given.problem)) return false;
  if (given.problem === "changed") return settleTakenTime(host);
  tellLost(host, "unsure", given.error);
  return true;
}

/** Asks the server what became of a noted time. False when it could not be asked. */
export async function settleTakenTime(host: DraftHost): Promise<boolean> {
  const note = host.readNote();
  if (note === null) return true;
  const opened = await host.open();
  if (opened.problem !== null) {
    if (isUnreachable(opened.problem)) return false;
    if (opened.problem === "changed") tellLost(host, "gone");
    else tellLost(host, "unsure", opened.error);
    return true;
  }
  host.releaseFiles(opened.value);
  const { draft, claim } = opened.value;
  // It kept its time, or somebody gave it another one.
  if (draft.sendAt !== null) {
    host.dropNote();
    return true;
  }
  // An older server names no opening: never on a guess.
  if (claim !== note.claim) {
    tellLost(host, "lost");
    return true;
  }
  return giveTimeBack(host, draft.revision);
}

export type DraftOpening<Filled> =
  | { readonly problem: null; readonly filled: Filled; readonly revision: number }
  | { readonly problem: "broken" | "noRoom" | "changed" }
  | { readonly problem: "failed"; readonly error: unknown };

/**
 * Takes the draft's time off and its text into a box. `fill` calls `confirm` once its files are
 * here, and writes to the box, and what it keeps of the time, only if that says yes.
 */
export async function openDraftForEditing<Filled extends { readonly error: string | null }>(
  host: DraftHost,
  seen: Pick<SessionDraft, "revision" | "sendAt">,
  claim: string,
  fill: (opened: SessionDraftOpenResult, confirm: () => Promise<boolean>) => Promise<Filled>,
): Promise<DraftOpening<Filled>> {
  // An earlier try may have been cut off with the time taken away.
  if (!(await settleTakenTime(host))) return { problem: "broken" };
  if (seen.sendAt !== null && !host.writeNote({ claim, sendAt: seen.sendAt })) {
    return { problem: "noRoom" };
  }
  const claimed = await host.setTime({ revision: seen.revision, sendAt: null, claim });
  if (claimed.problem !== null) {
    // The server may have failed after the change.
    if (claimed.problem === "failed") await settleTakenTime(host);
    else if (claimed.problem !== "lost") host.dropNote();
    return refusal(claimed);
  }
  let { revision } = claimed.value;
  const stop = async (answer: Exclude<DraftAnswer<unknown>, { readonly problem: null }>) => {
    if (answer.problem === "changed") await settleTakenTime(host);
    else if (answer.problem !== "lost") {
      if (claimed.value.claim === claim) await giveTimeBack(host, revision);
      else tellLost(host, "lost");
    }
    return refusal(answer);
  };
  const opened = await host.open();
  if (opened.problem !== null) return stop(opened);
  if (opened.value.draft.revision !== revision) {
    host.releaseFiles(opened.value);
    return stop({ problem: "changed", error: null });
  }
  let confirmed: DraftAnswer<SessionDraftSetTimeResult> | null = null;
  const filled = await fill(opened.value, async () => {
    confirmed = await host.setTime({ revision, sendAt: null, claim });
    if (confirmed.problem !== null) return false;
    ({ revision } = confirmed.value);
    return true;
  });
  host.releaseFiles(opened.value);
  if (filled.error === null) return { problem: null, filled, revision };
  const refused = confirmed as DraftAnswer<SessionDraftSetTimeResult> | null;
  return stop(
    refused !== null && refused.problem !== null
      ? refused
      : { problem: "failed", error: new Error(filled.error) },
  );
}

const refusal = ({
  problem,
  error,
}: Exclude<DraftAnswer<unknown>, { readonly problem: null }>): DraftOpening<never> =>
  problem === "changed"
    ? { problem }
    : problem === "lost"
      ? { problem: "broken" }
      : { problem: "failed", error };
