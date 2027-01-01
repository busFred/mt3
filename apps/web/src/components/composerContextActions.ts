import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { createContext, type MouseEvent } from "react";

export interface ComposerContextActions {
  environmentId: EnvironmentId | null;
  cwd?: string | undefined;
  projectId?: ProjectId | undefined;
  expandImage: (imageId: string) => void;
  /** The numbers of the draft's pictures, when they have some. */
  pictureNumbers?: ReadonlyMap<string, number>;
  /** Puts a new picture where the marked label is; its words stay. */
  replacePicture?: (file: File) => void;
  /** Drops a picture whose label is gone. Undo brings both back. */
  retirePicture?: (contextId: string) => void;
  expandVideo: (fileId: string) => void;
  openFile: (fileId: string) => void;
  retryFileUpload?: (fileId: string) => void;
  openMention: (path: string, line?: number) => void;
  openLink?: (event: MouseEvent<HTMLElement>, url: string) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
}

export const ComposerContextActionsContext = createContext<ComposerContextActions>({
  environmentId: null,
  expandImage: () => {},
  expandVideo: () => {},
  openFile: () => {},
  openMention: () => {},
  openPullRequest: () => {},
});
