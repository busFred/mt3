import {
  composerTargetKey,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { ensureDraftNames } from "../../lib/composerContextRecords";
import type { ComposerContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";

export function insertAttachmentReferencesForDraft(input: {
  target: ComposerThreadTarget;
  liveAttachmentTargetKey: string;
  references: ReadonlyArray<ComposerContextReference>;
  insertReferences: () => boolean;
}): boolean {
  if (composerTargetKey(input.target) !== input.liveAttachmentTargetKey) {
    // The shared editor now belongs to another draft or question.
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(input.target) ?? { prompt: "", reviewComments: [] };
    store.setPrompt(input.target, ensureDraftNames(draft, input.references).prompt);
    return true;
  }
  return input.insertReferences();
}
