import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import type {
  ComposerContextId,
  ComposerContextRecord,
  EnvironmentContextRecord,
  MachineFile,
} from "@t3tools/contracts/composerContext";
import type { FilesystemEntryMetadata } from "@t3tools/contracts/filesystem";
import type { ServerConfig } from "@t3tools/contracts/server";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import { fileBasename, joinedPath } from "@t3tools/shared/path";
import { getMessages, msg } from "gt-react";

import { resolveAssetUrl } from "../assets/assetUrls";
import { environmentFileUploadLimit } from "../components/chat/composerAttachmentFiles";
import type { ComposerFileAttachment } from "../composerDraftStore";
import type { ReviewCommentContext } from "../reviewCommentContext";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { assetEnvironment } from "../state/assets";
import { filesystemEnvironment } from "../state/filesystem";
import { environmentPresentations } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { readEnvironmentScope, readPreparedConnection } from "../state/session";
import { draftContextIds } from "./composerContextRecords";
import { randomUUID } from "./utils";

/** The largest file of another machine that a chat on this one can take a copy of. */
export function machineFileCopyLimit(
  config: ServerConfig | null,
  environmentId: EnvironmentId,
): number {
  const { maxFileAttachmentBytes } = environmentFileUploadLimit(
    config,
    readPreparedConnection(environmentId),
  );
  return Math.min(maxFileAttachmentBytes ?? 0, PROVIDER_SEND_TURN_MAX_FILE_BYTES);
}

export const isMachineFileCopied = (metadata: FilesystemEntryMetadata, limit: number): boolean =>
  metadata.kind === "file" && metadata.byteLength !== 0 && (metadata.byteLength ?? 0) <= limit;

const isMachineConnected = (environmentId: EnvironmentId): boolean =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.connection
    .phase === "connected";

const readMachineFileMetadata = (environmentId: EnvironmentId, { cwd, path }: MachineFile) =>
  executeAtomQuery(
    appAtomRegistry,
    filesystemEnvironment.getMetadata({ environmentId, input: { paths: [joinedPath(cwd, path)] } }),
    { reportFailure: false, refresh: true },
  );

/** The records whose file can no longer be read there, so the copy a message has is all there is. */
export async function machineFilesOutOfReach(
  records: ReadonlyArray<ComposerContextRecord>,
): Promise<ReadonlyMap<string, ComposerContextId>> {
  const found = await Promise.all(
    records.map(async (record) => {
      if (record.kind !== "environment" || !("file" in record) || !record.file?.copy) return [];
      const metadata = isMachineConnected(record.environmentId)
        ? await readMachineFileMetadata(record.environmentId, record.file)
        : null;
      return metadata?._tag === "Success" && metadata.value.entries[0]?.kind === "file"
        ? []
        : [[record.contextId, record.file.copy.contextId] as const];
    }),
  );
  return new Map(found.flat());
}

/** Says which machine and folder it is from, so it stays apart from a file of the same name here. */
function copyName({ machine, path }: MachineFile): string {
  const name = [machine, ...path.split("/")].join(" - ").replaceAll(/[\\/:*?"<>|]+/gu, " ");
  return name.length <= 255 ? name : name.slice(-255).trimStart();
}

/**
 * Reads the files of other machines that `prompt` names, for the message sent now. Folders and
 * files over the limit stay as they are, without a copy. Throws what to tell the user when one
 * cannot be read: the message then stays in the composer.
 */
export async function readMachineFileCopies(input: {
  readonly environmentId: EnvironmentId;
  readonly prompt: string;
  readonly reviewComments: ReadonlyArray<ReviewCommentContext>;
  readonly records: ReadonlyArray<EnvironmentContextRecord>;
  readonly attachmentCount: number;
}): Promise<{
  readonly records: ReadonlyArray<EnvironmentContextRecord>;
  readonly copies: ReadonlyArray<ComposerFileAttachment>;
}> {
  const m = await getMessages();
  const named = new Set(draftContextIds(input.prompt, input.reviewComments));
  const limit = machineFileCopyLimit(
    appAtomRegistry.get(environmentServerConfigsAtom).get(input.environmentId) ?? null,
    input.environmentId,
  );
  const copies: ComposerFileAttachment[] = [];
  const records = await Promise.all(
    input.records.map(async (record) => {
      const { file, environmentId } = record;
      if (file?.kind !== "file" || !named.has(record.contextId)) return record;
      const { cwd, path, machine } = file;
      const name = fileBasename(path);
      const connection = readPreparedConnection(environmentId);
      if (!connection || !isMachineConnected(environmentId)) {
        throw new Error(
          m(
            msg`${{ machine }} is not connected, so ${{ name }} cannot be copied. Connect it or remove the file, then send again.`,
          ),
        );
      }
      if (!readEnvironmentScope(environmentId, AuthFilesystemReadScope)) {
        throw new Error(m(msg`This connection cannot read files on ${{ machine }}.`));
      }
      const metadata = await readMachineFileMetadata(environmentId, file);
      if (metadata._tag === "Failure") throw squashAtomCommandFailure(metadata);
      const entry = metadata.value.entries[0];
      if (!entry) throw new Error(m(msg`${{ name }} is no longer on ${{ machine }}.`));
      if (!isMachineFileCopied(entry, limit)) return record;
      const asset = await executeAtomQuery(
        appAtomRegistry,
        assetEnvironment.createUrl({
          environmentId,
          input: {
            resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" },
          },
        }),
        { reportFailure: false, refresh: true },
      );
      if (asset._tag === "Failure") throw squashAtomCommandFailure(asset);
      const url = resolveAssetUrl(connection.httpBaseUrl, asset.value.relativeUrl);
      const blob = url === null ? null : await downloadBlob(url);
      if (blob === null) {
        throw new Error(m(msg`${{ name }} could not be copied from ${{ machine }}. Try again.`));
      }
      const copy = {
        type: "file" as const,
        id: randomUUID(),
        name: copyName(file),
        mimeType: entry.mimeType ?? (blob.type || "application/octet-stream"),
        sizeBytes: blob.size,
      };
      copies.push({ ...copy, file: new File([blob], copy.name, { type: copy.mimeType }) });
      return {
        ...record,
        file: {
          ...file,
          copy: { contextId: toKindScopedComposerContextId("file", copy.id), name: copy.name },
        },
      };
    }),
  );
  if (input.attachmentCount + copies.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
    throw new Error(
      m(
        msg`A message can have at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} attachments.`,
      ),
    );
  }
  return { records, copies };
}

async function downloadBlob(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}
