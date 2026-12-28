import type { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  formatComposerContextHref,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useClientSettings } from "../../hooks/useSettings";
import { smallPictures, pictureNumbers } from "./sentPictures.logic";

interface ComposerPicture {
  readonly id: string;
  readonly source?: { readonly kind: string } | undefined;
  /** How the text names it. A new picture's follows from its id. */
  readonly contextIds?: ReadonlyArray<ComposerContextId>;
}

/** The numbers a draft's pictures will have once it is sent, after those of an edited message. */
export function useComposerPictureNumbers(
  target: ScopedThreadRef | DraftId,
  images: ReadonlyArray<ComposerPicture>,
): ReadonlyMap<string, number> {
  const inEditorLayout = useClientSettings((settings) => settings.layoutMode === "vscode");
  // A string, so typing renders nothing unless the order changes.
  const order = useComposerDraftStore((store) => {
    if (!inEditorLayout || images.length < 2) return "";
    const prompt = store.getComposerDraft(target)?.prompt ?? "";
    const named = images
      .flatMap(({ id, contextIds }) =>
        (contextIds ?? [toKindScopedComposerContextId("image", id)]).map((contextId) => ({
          id,
          at: prompt.indexOf(formatComposerContextHref("image", contextId)),
        })),
      )
      .filter(({ at }) => at >= 0)
      .toSorted((left, right) => left.at - right.at);
    return JSON.stringify(
      smallPictures(
        images,
        named.map(({ id }) => id),
      ).map(({ id }) => id),
    );
  });
  return pictureNumbers(order === "" ? [] : (JSON.parse(order) as string[]).map((id) => ({ id })));
}
