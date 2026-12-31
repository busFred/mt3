import {
  isEnvironmentRpcUnavailable,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { SessionDraftError, SessionDraftId } from "@t3tools/contracts/sessionDrafts";
import * as Record from "effect/Record";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { getMessages, msg } from "gt-react";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { getClientSettings } from "../../hooks/useSettings";
import { releasePersistedAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { draftErrorText, isAnswerLost } from "./DraftsControl";
import { formatDraftTime, isAhead } from "./draftTime";

const STORAGE_KEY = "t3code:draft-taken-times:v1";
const TakenTime = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  /** The server names it as long as nobody else opened or changed the draft since. */
  claim: Schema.String,
  sendAt: Schema.String,
});
/** By the draft's id: times that are off their draft while its text is not in the box yet. */
const TakenTimes = Schema.Record(Schema.String, TakenTime);
const NONE: typeof TakenTimes.Type = {};

const readAll = () => readLocalStorageValue(STORAGE_KEY, NONE, TakenTimes);
const update = (change: (times: typeof TakenTimes.Type) => typeof TakenTimes.Type) =>
  writeLocalStorageValue(STORAGE_KEY, change, NONE, TakenTimes);

const readTakenTime = (id: SessionDraftId) => readAll()[id];

/** False when the browser did not store it: a restart would lose the time. */
export function noteTakenTime(id: SessionDraftId, taken: typeof TakenTime.Type): boolean {
  update((times) => ({ ...times, [id]: taken }));
  return readTakenTime(id)?.claim === taken.claim;
}

export const forgetTakenTime = (id: SessionDraftId) => update(Record.remove(id));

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

/** Opening a draft makes fresh uploads of its files. */
export function releaseOpenedFiles(
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<ChatAttachment>,
) {
  for (const { id } of attachments) {
    releasePersistedAttachmentUpload({ id, environmentId, attachmentId: id });
  }
}

const isDraftError = Schema.is(SessionDraftError);
const isChanged = (error: unknown) => isDraftError(error) && error.reason === "changed";

/** Keeps the time for the next connection, or says that it is gone. */
async function settleFailure(id: SessionDraftId, result: AsyncResult.Failure<unknown, unknown>) {
  const error = squashAtomCommandFailure(result);
  if (isAnswerLost(result) || isEnvironmentRpcUnavailable(error)) return;
  forgetTakenTime(id);
  // Somebody sent or removed the draft.
  if (isChanged(error)) return;
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "warning",
      title: m(msg("A draft may have lost its time")),
      description: draftErrorText(error, m),
      timeout: 0,
    }),
  );
}

/** Puts the noted time back on the draft, whose `revision` is the one of its claim. */
export async function putTimeBack(id: SessionDraftId, revision: number): Promise<void> {
  const taken = readTakenTime(id);
  if (!taken) return;
  const { environmentId, threadId, sendAt } = taken;
  if (isAhead(sendAt, new Date())) {
    const timed = await runAtomCommand(
      appAtomRegistry,
      sessionDraftEnvironment.setTime,
      { environmentId, input: { threadId, id, revision, sendAt } },
      { reportFailure: false },
    );
    if (timed._tag === "Success") return forgetTakenTime(id);
    // Somebody was faster, so the server has to say what became of the draft.
    if (isChanged(squashAtomCommandFailure(timed))) return settleTakenTime(id);
    return settleFailure(id, timed);
  }
  // It would go out at once.
  return tellTimeLost(id, sendAt);
}

async function tellTimeLost(id: SessionDraftId, sendAt: string) {
  forgetTakenTime(id);
  const m = await getMessages();
  const time = formatDraftTime(sendAt, getClientSettings().timestampFormat);
  toastManager.add(
    stackedThreadToast({
      type: "warning",
      title: m(msg("A draft lost its time")),
      description: m(
        msg`It was set for ${{ time }}. It does not go out by itself any more. Look at its session's list.`,
      ),
      timeout: 0,
    }),
  );
}

/** Asks the server what became of a noted time. False when it could not be asked. */
export async function restoreTakenTime(id: SessionDraftId): Promise<boolean> {
  await settleTakenTime(id);
  return readTakenTime(id) === undefined;
}

async function settleTakenTime(id: SessionDraftId): Promise<void> {
  const taken = readTakenTime(id);
  if (!taken) return;
  const { environmentId, threadId, sendAt } = taken;
  const opened = await runAtomCommand(
    appAtomRegistry,
    sessionDraftEnvironment.open,
    { environmentId, input: { threadId, id } },
    { reportFailure: false },
  );
  if (opened._tag === "Failure") return settleFailure(id, opened);
  const { draft, attachments, claim } = opened.value;
  releaseOpenedFiles(environmentId, attachments);
  // It kept its time, or somebody gave it another one.
  if (draft.sendAt !== null) return forgetTakenTime(id);
  // Another computer has it or took the time off, or the server cannot know: never on a guess.
  if (claim !== taken.claim) return tellTimeLost(id, sendAt);
  return putTimeBack(id, draft.revision);
}

/** After a cut or a restart. */
export async function restoreTakenTimes(connected: ReadonlySet<string>): Promise<void> {
  const waiting = Object.entries(readAll()).filter(([, taken]) =>
    connected.has(taken.environmentId),
  );
  await Promise.all(
    waiting.map(([key]) => {
      const id = SessionDraftId.make(key);
      return withDraftTime(id, () => restoreTakenTime(id));
    }),
  );
}
