import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  formatComposerContextHref,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useClientSettings } from "../../hooks/useSettings";
import { numberedPictures, pictureNumbers } from "./sentPictures.logic";

/** The numbers a draft's pictures will have once it is sent. */
export function useComposerPictureNumbers(
  target: ScopedThreadRef | DraftId,
  images: ReadonlyArray<ComposerImageAttachment>,
): ReadonlyMap<string, number> {
  const inEditorLayout = useClientSettings((settings) => settings.layoutMode === "vscode");
  // A string, so typing renders nothing unless the order changes.
  const order = useComposerDraftStore((store) => {
    if (!inEditorLayout || images.length < 2) return "";
    const prompt = store.getComposerDraft(target)?.prompt ?? "";
    const named = images
      .map(({ id }) => ({
        id,
        at: prompt.indexOf(
          formatComposerContextHref("image", toKindScopedComposerContextId("image", id)),
        ),
      }))
      .filter(({ at }) => at >= 0)
      .toSorted((left, right) => left.at - right.at);
    return JSON.stringify(
      numberedPictures(
        images,
        named.map(({ id }) => id),
      ).map(({ id }) => id),
    );
  });
  return pictureNumbers(order === "" ? [] : (JSON.parse(order) as string[]).map((id) => ({ id })));
}
