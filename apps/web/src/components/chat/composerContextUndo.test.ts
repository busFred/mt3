import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { describe, expect, it } from "vite-plus/test";

import type { ComposerImageAttachment } from "../../composerDraftStore";
import { buildMessageContext, previewAnnotationContextId } from "../../lib/composerContextRecords";
import {
  movePictures,
  reconcileAttachmentContextReferences,
  type RetainedAttachmentContextPayloads,
  retireReplacedPictures,
  unnamedPictureIds,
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
    takenPictures: new Map(),
    arrivingPictures: new Set(),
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
        change: { before: "", after: "", history: "undo", named: true },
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
        change: { before, after, history, named },
        retained,
      });
    expect(change(text, "see ", [shown]).imagesToRemove).toEqual(gone);
    if (!named) return;
    expect(change("see ", "see it", [{ ...shown, id: "other" }]).imagesToRemove).toEqual([]);
    expect(change("see ", text, [], "undo").imagesToRestore).toEqual([shown]);
    expect(change(text, "see ", [shown], "redo").imagesToRemove).toEqual(gone);
  });

  it("takes a pasted picture away again with undo, and brings it back with redo", () => {
    const retained = retention();
    const pasted = { ...image, id: "pasted" };
    const text = "[Image #1](t3-context://v1/image/image_pasted)";
    const change = (before: string, after: string, history: "undo" | "redo", shown: boolean) =>
      reconcileAttachmentContextReferences({
        referencedContextIds: new Set(after === text ? ["image_pasted"] : []),
        files: [],
        images: shown ? [pasted] : [],
        previewAnnotations: [],
        change: { before, after, history, named: true },
        retained,
      });
    expect(change(text, "", "undo", true).imagesToRemove).toEqual(["pasted"]);
    expect(change("", text, "redo", false).imagesToRestore).toEqual([pasted]);
  });

  it("moves pictures without a label out and back, also one that is still on its way", () => {
    const { takenPictures: taken } = retention();
    const plain = { ...image, id: "plain" };
    const named = { ...image, id: "named" };
    const pictureIds = unnamedPictureIds({
      images: [plain, named],
      queued: [],
      namedContextIds: new Set(["image_named"]),
      arriving: new Set(["image_late"]),
    });
    expect(pictureIds).toEqual(["image_plain", "image_late"]);
    const move = (joins: boolean, images: ComposerImageAttachment[]) => {
      const changes = movePictures({
        move: { pictureIds, joins },
        images,
        queued: [],
        removedQueued: [],
        taken,
      });
      return [changes.imagesToRemove, changes.imagesToRestore];
    };
    expect(move(false, [plain, named])).toEqual([["plain"], []]);
    expect(taken.get("image_late")).toBeNull();
    expect(move(true, [named])).toEqual([[], [plain]]);
    expect(taken.size).toBe(0);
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
