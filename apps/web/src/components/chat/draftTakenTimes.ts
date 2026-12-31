import {
  type AtomCommandResult,
  isEnvironmentRpcUnavailable,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SessionDraftError, SessionDraftId } from "@t3tools/contracts/sessionDrafts";
import {
  type DraftAnswer,
  type DraftHost,
  type LostDraftTime,
  settleTakenTime,
} from "@t3tools/shared/draftOpening";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { getClientSettings } from "../../hooks/useSettings";
import { releasePersistedAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { draftErrorText, isAnswerLost } from "./DraftsControl";
import { formatDraftTime } from "./draftTime";

export const KEPT_TIMES_STORAGE_KEY = "t3code:draft-kept-times:v2";
/**
 * Times that are off their draft: by session once the text is in its box, by draft before that. In
 * one entry of the browser, so that a time moves from one to the other in a single write.
 */
export const KeptTimes = Schema.Record(
  Schema.String,
  Schema.Struct({
    sendAt: Schema.String,
    /** What the box held before: undo leads back there. */
    textBefore: Schema.NullOr(Schema.String),
    /** This computer has not stored all of the box yet, so the list has the draft too. */
    isUnstored: Schema.optionalKey(Schema.Literal(true)),
    taken: Schema.optionalKey(
      Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId, claim: Schema.String }),
    ),
  }),
);
export const NO_KEPT_TIMES: typeof KeptTimes.Type = {};

const DRAFT_PREFIX = "draft:";
const noteKey = (id: SessionDraftId) => `${DRAFT_PREFIX}${id}`;
const readAll = () => readLocalStorageValue(KEPT_TIMES_STORAGE_KEY, NO_KEPT_TIMES, KeptTimes);
const update = (change: (times: typeof KeptTimes.Type) => typeof KeptTimes.Type) =>
  writeLocalStorageValue(KEPT_TIMES_STORAGE_KEY, change, NO_KEPT_TIMES, KeptTimes);

/** The text is in the box of this session, so its time stays there and never goes back by itself. */
export function moveTakenTimeToBox(
  id: SessionDraftId,
  sessionKey: string,
  textBefore: string | null,
) {
  const note = readAll()[noteKey(id)];
  if (note === undefined) return;
  const { sendAt } = note;
  const move = (text: string | null) =>
    update((times) => ({
      ...Record.remove(times, noteKey(id)),
      [sessionKey]: { sendAt, textBefore: text, isUnstored: true },
    }));
  move(textBefore);
  // Without that text it is shorter than the note, so it fits into a full browser storage too.
  if (noteKey(id) in readAll()) move(null);
}

/** Both the box and its time survive a restart now. */
export const markBoxStored = (sessionKey: string) =>
  update((times) => {
    const kept = times[sessionKey];
    if (!kept?.isUnstored) return times;
    const { isUnstored: _, ...stored } = kept;
    return { ...times, [sessionKey]: stored };
  });

const pageLocks = new Map<string, Promise<unknown>>();

/** One at a time for a draft: its time must not come back while another tab fills its box. */
export function withDraftTime<A>(id: SessionDraftId, run: () => Promise<A>): Promise<A> {
  const name = `t3code:draft-time:${id}`;
  if (navigator.locks) return navigator.locks.request(name, run);
  // Plain HTTP has no Web Locks, so only the windows of this page wait for each other.
  const turn = (pageLocks.get(name) ?? Promise.resolve()).then(run, run);
  pageLocks.set(name, turn);
  return turn;
}

const isDraftError = Schema.is(SessionDraftError);

function toAnswer<A>(result: AtomCommandResult<A, unknown>): DraftAnswer<A> {
  if (result._tag === "Success") return { problem: null, value: result.value };
  const error = squashAtomCommandFailure(result);
  if (isAnswerLost(result)) return { problem: "lost", error };
  if (isEnvironmentRpcUnavailable(error)) return { problem: "offline", error };
  return { problem: isDraftError(error) ? error.reason : "failed", error };
}

export async function tellTimeLost({ kind, sendAt, error }: LostDraftTime): Promise<void> {
  const m = await getMessages();
  const time = formatDraftTime(sendAt, getClientSettings().timestampFormat);
  const [title, description] =
    kind === "gone"
      ? [
          m(msg("A timed draft is not on the list any more")),
          m(msg`It was set for ${{ time }} and was sent, removed or opened on another computer.`),
        ]
      : kind === "unsure"
        ? [
            m(msg("A draft may have lost its time")),
            `${m(msg`It was set for ${{ time }}.`)} ${draftErrorText(error, m)}`,
          ]
        : [
            m(msg("A draft lost its time")),
            m(
              msg`It was set for ${{ time }}. It does not go out by itself any more. Look at its session's list.`,
            ),
          ];
  toastManager.add(stackedThreadToast({ type: "warning", title, description, timeout: 0 }));
}

export function draftHostOf(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  id: SessionDraftId,
): DraftHost {
  const quiet = { reportFailure: false };
  const draft = { threadId, id };
  return {
    open: async () =>
      toAnswer(
        await runAtomCommand(
          appAtomRegistry,
          sessionDraftEnvironment.open,
          { environmentId, input: draft },
          quiet,
        ),
      ),
    setTime: async (input) =>
      toAnswer(
        await runAtomCommand(
          appAtomRegistry,
          sessionDraftEnvironment.setTime,
          { environmentId, input: { ...draft, ...input } },
          quiet,
        ),
      ),
    readNote: () => {
      const note = readAll()[noteKey(id)];
      return note?.taken ? { claim: note.taken.claim, sendAt: note.sendAt } : null;
    },
    writeNote: ({ claim, sendAt }) => {
      const taken = { environmentId, threadId, claim };
      update((times) => ({ ...times, [noteKey(id)]: { sendAt, textBefore: null, taken } }));
      return readAll()[noteKey(id)]?.taken?.claim === claim;
    },
    dropNote: () => update(Record.remove(noteKey(id))),
    releaseFiles: ({ attachments }) => {
      for (const { id: uploadId } of attachments) {
        releasePersistedAttachmentUpload({ id: uploadId, environmentId, attachmentId: uploadId });
      }
    },
    tell: (lost) => void tellTimeLost(lost),
    now: () => Date.now(),
  };
}

/** After a cut or a restart. */
export async function restoreTakenTimes(connected: ReadonlySet<string>): Promise<void> {
  await Promise.all(
    Object.entries(readAll()).map(([key, { taken }]) => {
      if (!taken || !connected.has(taken.environmentId)) return;
      const id = SessionDraftId.make(key.slice(DRAFT_PREFIX.length));
      return withDraftTime(id, () =>
        settleTakenTime(draftHostOf(taken.environmentId, taken.threadId, id)),
      );
    }),
  );
}
