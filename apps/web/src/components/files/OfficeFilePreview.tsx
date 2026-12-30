import type { OfficePreviewKind } from "@t3tools/shared/filePreview";
import { lazy, Suspense, useState } from "react";

import { FileSurfaceLoading } from "./fileSurfaceChrome";
import type { NotebookPreviewComponent } from "./NotebookPreview";

const OfficeViewer = lazy(() => import("./OfficeViewer"));

export function OfficeFilePreview(props: {
  readonly src: string;
  readonly name: string;
  readonly kind: OfficePreviewKind;
  readonly sizeBytes?: number;
  readonly isLocalFile?: boolean;
  readonly onLoad?: () => void;
  // Passed in: the EPUB page bundles this file too, and an import() of the notebook viewer here
  // would split the main app's start into many small chunks.
  readonly NotebookPreview?: NotebookPreviewComponent;
}) {
  const [loadAnyway, setLoadAnyway] = useState(false);
  const allowLargeFile = props.isLocalFile === true || loadAnyway;
  return (
    <Suspense fallback={<FileSurfaceLoading />}>
      <OfficeViewer
        key={JSON.stringify([props.src, props.kind, props.sizeBytes, allowLargeFile])}
        {...props}
        allowLargeFile={allowLargeFile}
        onLoadAnyway={() => setLoadAnyway(true)}
      />
    </Suspense>
  );
}
