import {
  resolveThreadRequest,
  type ThreadListStatusInput,
  worksBesideQuestion,
} from "@t3tools/client-runtime/state/thread-status";

/** "beside" is a question the agent works on without waiting for. */
export type NeedsYouKind = NonNullable<ReturnType<typeof resolveThreadRequest>> | "beside";

/** What this thread itself needs from the user. */
export function needsYouKindOf(thread: ThreadListStatusInput): NeedsYouKind | null {
  const request = resolveThreadRequest(thread);
  return request === "input" && worksBesideQuestion(thread) ? "beside" : request;
}
