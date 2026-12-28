import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { SessionDraftError } from "@t3tools/contracts/sessionDrafts";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { restoreMessageToDraft } from "./chatViewSend";
import type { UnsentBox, UnsentServer } from "./unsentSync";

const isDraftError = Schema.is(SessionDraftError);

export function unsentServer(
  { environmentId, threadId, draftTarget }: UnsentBox,
  createAssetUrl: Parameters<typeof restoreMessageToDraft>[0]["createAssetUrl"],
): UnsentServer {
  const { live, saveUnsent, openUnsent } = sessionDraftEnvironment;
  return {
    subscribe: (onUnsent) =>
      appAtomRegistry.subscribe(
        live({ environmentId, input: { threadId } }),
        (result) => {
          const list = AsyncResult.getOrElse(result, () => null);
          if (list !== null) onUnsent(list.unsent ?? null);
        },
        { immediate: true },
      ),
    save: async (content) => {
      const saved = await runAtomCommand(
        appAtomRegistry,
        saveUnsent,
        { environmentId, input: { threadId, ...content } },
        { reportFailure: false },
      );
      if (saved._tag === "Success") return saved.value;
      const error = squashAtomCommandFailure(saved);
      return isDraftError(error) && error.reason === "changed" ? "changed" : "failed";
    },
    open: async () => {
      const opened = await runAtomCommand(
        appAtomRegistry,
        openUnsent,
        { environmentId, input: { threadId } },
        { reportFailure: false },
      );
      return opened._tag === "Success" ? opened.value : null;
    },
    restore: ({ text, attachments, context }, options) =>
      restoreMessageToDraft({
        message: { text, attachments, ...(context ? { context } : {}) },
        environmentId,
        threadId,
        draftTarget,
        composerHasPendingAttachments: false,
        createAssetUrl,
        isUnsent: true,
        ...options,
      }),
  };
}
