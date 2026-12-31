export const REMOTE_QUESTION_MESSAGE_PREFIX = "message:remote-question:";

export function remoteQuestionPrefix(taskId: string) {
  return `remote-question:${encodeURIComponent(taskId)}:`;
}

export function remoteQuestionMessagePrefix(taskId: string) {
  return `message:${remoteQuestionPrefix(taskId)}`;
}

export function remoteQuestionNotice(
  taskId: string,
  environmentId: string,
  threadId: string,
  requestId: string,
) {
  return `Delegated task ${taskId} is blocked on a question. Use t3_pending_request with ${JSON.stringify({ environmentId, threadId, requestId })} for both actions. Read it with action read. If still pending, answer with action respond when the user's words, the code or the docs settle it. If the choice is the user's, ask them first; else pick one and call it your assumption.`;
}
