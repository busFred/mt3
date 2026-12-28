import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentContextRecord, MachineFile } from "@t3tools/contracts/composerContext";
import { fileBasename, joinedPath } from "@t3tools/shared/path";
import { useGT } from "gt-react";

import { useTheme } from "~/hooks/useTheme";
import { isMachineFileCopied, machineFileCopyLimit } from "~/lib/machineFileCopies";
import { useEnvironmentLabel, useEnvironmentMachine } from "~/state/environments";
import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentConnection } from "~/state/presentation";
import { useEnvironmentQuery } from "~/state/query";
import { environmentServerConfigsAtom } from "~/state/server";
import { PierreEntryIcon } from "./chat/PierreEntryIcon";
import { documentChipKindForFileName } from "../pierre-icons";
import { ContextChip, ContextChipLabel } from "./ContextChip";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

/** Inline chip for a mentioned machine or one of its files, in the composer and in sent messages. */
export function EnvironmentContextChip(props: {
  record: EnvironmentContextRecord;
  copyMarkdown?: string;
  /** The machine the chat runs on, while the message is not sent. */
  draftEnvironmentId?: EnvironmentId | null;
}) {
  const { file } = props.record;
  return file ? <MachineFileChip {...props} file={file} /> : <MachineChip {...props} />;
}

/** Prefers the name this client knows the machine by, and draws it with its machine icon. */
function MachineChip(props: { record: EnvironmentContextRecord; copyMarkdown?: string }) {
  const gt = useGT();
  const knownLabel = useEnvironmentLabel(props.record.environmentId);
  const machineKind = useEnvironmentMachine(props.record.environmentId);
  const label = knownLabel?.trim() || props.record.label;
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="environment"
          tabIndex={0}
          aria-label={gt`Machine, ${{ label }}`}
          data-markdown-copy={props.copyMarkdown}
        >
          <EnvironmentMachineIcon kind={machineKind} />
          <ContextChipLabel>{label}</ContextChipLabel>
        </ContextChip>
      }
      label={knownLabel !== null ? gt`T3 Code environment` : gt`Machine not in this app`}
    />
  );
}

/**
 * A file of another machine. In the composer it says ahead when only its path will be sent; in a
 * sent message its record says whether a copy went along.
 */
function MachineFileChip(props: {
  record: EnvironmentContextRecord;
  file: MachineFile;
  copyMarkdown?: string | undefined;
  /** The machine the chat runs on, while the message is not sent. */
  draftEnvironmentId?: EnvironmentId | null | undefined;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const { file, draftEnvironmentId } = props;
  const { environmentId } = props.record;
  const machine = useEnvironmentLabel(environmentId)?.trim() || file.machine;
  const isDraft = draftEnvironmentId != null;
  const isConnected = useEnvironmentConnection(environmentId).connection?.phase === "connected";
  const fullPath = joinedPath(file.cwd, file.path);
  const config = useAtomValue(environmentServerConfigsAtom, (configs) =>
    isDraft ? (configs.get(draftEnvironmentId) ?? null) : null,
  );
  const metadata = useEnvironmentQuery(
    isDraft && isConnected && file.kind === "file"
      ? filesystemEnvironment.getMetadata({ environmentId, input: { paths: [fullPath] } })
      : null,
  ).data?.entries[0];
  const isPathOnly =
    file.kind === "directory" ||
    (isDraft
      ? metadata != null &&
        config !== null &&
        !isMachineFileCopied(metadata, machineFileCopyLimit(config, draftEnvironmentId))
      : file.copy === undefined);
  const name = fileBasename(file.path);
  const note = !isDraft
    ? isPathOnly
      ? gt`The agent got its path, not its content.`
      : gt`The agent got a copy, made when the message was sent.`
    : file.kind === "directory"
      ? gt`A folder is not copied. The agent gets its path.`
      : isPathOnly
        ? metadata?.byteLength === 0
          ? gt`Empty, so it is not copied. The agent gets its path.`
          : gt`Too large to copy. The agent gets its path.`
        : isConnected
          ? gt`The agent gets a copy when you send the message.`
          : gt`${{ machine }} is not connected. It must be when you send the message.`;
  return (
    <SharedTooltipTrigger
      className="whitespace-pre-wrap"
      label={`${machine}: ${fullPath}\n${note}`}
      render={
        <ContextChip
          kind={documentChipKindForFileName(file.path) ?? "mention"}
          tabIndex={0}
          aria-label={gt`${{ name }} on ${{ machine }}. ${{ note }}`}
          data-markdown-copy={props.copyMarkdown}
        >
          <PierreEntryIcon pathValue={file.path} kind={file.kind} theme={resolvedTheme} />
          <ContextChipLabel>{name}</ContextChipLabel>
          <span className="ms-0.5 inline-flex min-w-0 items-center border-s border-current ps-1 text-3xs">
            <span className="truncate">{isPathOnly ? gt`${{ machine }}, path only` : machine}</span>
          </span>
        </ContextChip>
      }
    />
  );
}
