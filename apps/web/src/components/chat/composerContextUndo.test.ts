import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { describe, expect, it } from "vite-plus/test";

import type { ComposerImageAttachment } from "../../composerDraftStore";
import { buildMessageContext, previewAnnotationContextId } from "../../lib/composerContextRecords";
import {
  type ComposerTextChange,
  reconcileAttachmentContextReferences,
  reconcileUnnamedPictures,
  type RetainedAttachmentContextPayloads,
  retireReplacedPictures,
} from "./composerContextUndo";

const binary = new File(["binary"], "context.png", { type: "image/png" });
const image = {
  type: "image",
  id: "annotation-1",
  name: "annotation.png",
  mimeType: "image/png",
  sizeBytes: binary.size,
  previewUrl: "blob:annotation",
  file: binary,
} satisfies ComposerImageAttachment;
const annotation = {
  id: "annotation-1",
  pageUrl: "https://example.com",
  pageTitle: "Example",
  comment: "Fix this",
  elements: [],
  regions: [],
  strokes: [],
  styleChanges: [],
  screenshot: {
    dataUrl: "data:image/png;base64,YmluYXJ5",
    width: 1,
    height: 1,
    cropRect: { x: 0, y: 0, width: 1, height: 1 },
  },
  createdAt: "2026-01-01T00:00:00.000Z",
} satisfies PreviewAnnotationPayload;

function retention(): RetainedAttachmentContextPayloads {
  return {
    files: new Map(),
    previewAnnotations: new Map(),
    swappedImages: new Map(),
    restoredQueuedImageIds: new Set(),
    unnamedPictures: new Map(),
  };
}

describe("reconcileAttachmentContextReferences", () => {
  it("swaps a replaced picture back with undo, and again with redo", () => {
    const retained = retention();
    const [older, newer] = ["older", "newer"].map((id) => ({ ...image, id }));
    const oldId = "image_older";
    const newId = "image_newer";
    const retire = (prompt: string) =>
      retireReplacedPictures({
        replaced: [oldId],
        added: [{ contextId: newId }],
        prompt,
        images: [older!],
        queued: [],
        swapped: retained.swappedImages,
      });
    expect(retire(`[words](t3-context://v1/image/${oldId})`).images).toEqual([]);
    expect(retire(`[words](t3-context://v1/image/${newId})`).images).toEqual(["older"]);

    const change = (named: string, images: ComposerImageAttachment[]) =>
      reconcileAttachmentContextReferences({
        referencedContextIds: new Set([named]),
        files: [],
        images,
        previewAnnotations: [],
        change: { before: "", after: "", history: "undo", named: true, unnamed: true },
        retained,
      });
    const undone = change(oldId, [newer!]);
    expect([undone.imagesToRemove, undone.imagesToRestore]).toEqual([["newer"], [older]]);
    const redone = change(newId, [older!]);
    expect([redone.imagesToRemove, redone.imagesToRestore]).toEqual([["older"], [newer]]);
  });

  it.each([
    { named: true, gone: ["named"] },
    { named: false, gone: [] },
  ])("takes a picture along with its label when set to $named", ({ named, gone }) => {
    const retained = retention();
    const shown = { ...image, id: "named" };
    const text = "see [Image #1](t3-context://v1/image/image_named)";
    const change = (
      before: string,
      after: string,
      images: ComposerImageAttachment[],
      history?: "undo" | "redo",
    ) =>
      reconcileAttachmentContextReferences({
        referencedContextIds: new Set(after === text ? ["image_named"] : []),
        files: [],
        images,
        previewAnnotations: [],
        change: { before, after, history, named, unnamed: true },
        retained,
      });
    expect(change(text, "see ", [shown]).imagesToRemove).toEqual(gone);
    if (!named) return;
    expect(change("see ", "see it", [{ ...shown, id: "other" }]).imagesToRemove).toEqual([]);
    expect(change("see ", text, [], "undo").imagesToRestore).toEqual([shown]);
    expect(change(text, "see ", [shown], "redo").imagesToRemove).toEqual(gone);
  });

  it("takes pictures without a label along with the whole text only", () => {
    const retained = retention().unnamedPictures;
    const [plain, named] = ["plain", "named"].map((id) => ({ ...image, id }));
    const run = (
      change: Omit<ComposerTextChange, "named" | "unnamed"> & { unnamed?: boolean },
      images: ComposerImageAttachment[] = [plain!, named!],
    ) => {
      const { remove, restore } = reconcileUnnamedPictures({
        change: { named: true, unnamed: true, ...change },
        images,
        queued: [],
        removedQueued: [],
        namedContextIds: new Set(["image_named"]),
        retained,
      });
      return [remove.images, restore.images].map((list) => list.map(({ id }) => id));
    };
    expect(run({ before: "a", after: "" })).toEqual([[], []]);
    expect(run({ before: "all", after: "", tookEverything: true, unnamed: false })).toEqual([
      [],
      [],
    ]);
    expect(run({ before: "all", after: "", tookEverything: true })).toEqual([["plain"], []]);
    expect(run({ before: "", after: "all", history: "undo" }, [])).toEqual([[], ["plain"]]);
    expect(run({ before: "all", after: "", history: "undo" })).toEqual([[], []]);
    expect(run({ before: "all", after: "", history: "redo" })).toEqual([["plain"], []]);
  });

  it("restores an annotation and its screenshot attachment after undo", () => {
    const retained = retention();
    const removed = reconcileAttachmentContextReferences({
      referencedContextIds: new Set(),
      files: [],
      images: [image],
      previewAnnotations: [annotation],
      retained,
    });
    expect(removed.annotationIdsToRemove).toEqual(["annotation-1"]);

    const restored = reconcileAttachmentContextReferences({
      referencedContextIds: new Set([previewAnnotationContextId(annotation.id)]),
      files: [],
      images: [],
      previewAnnotations: [],
      retained,
    });
    expect(restored.annotationsToRestore).toEqual([{ annotation, image }]);
    expect(restored.annotationsToRestore[0]?.annotation.screenshot?.dataUrl).toBe(
      "data:image/png;base64,YmluYXJ5",
    );
    expect(restored.annotationsToRestore[0]?.image?.file).toBe(binary);
    expect(
      buildMessageContext({
        terminalContexts: [],
        reviewComments: [],
        previewAnnotations: restored.annotationsToRestore.map((entry) => entry.annotation),
        attachments: [
          {
            attachment: restored.annotationsToRestore[0]!.image!,
            attachmentId: "uploaded-screenshot",
          },
        ],
      })?.records,
    ).toEqual([
      expect.objectContaining({
        kind: "preview-annotation",
        screenshotContextId: "image_annotation-1",
      }),
      expect.objectContaining({
        kind: "image",
        contextId: "image_annotation-1",
        attachmentId: "uploaded-screenshot",
      }),
    ]);
  });
});
