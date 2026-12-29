import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  SessionUpdateId,
  SessionUpdateSection,
  SessionUpdateVersion,
} from "@t3tools/contracts/sessionUpdates";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { sessionUpdateEnvironment } from "~/state/sessionUpdates";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../ui/menu";

const CURRENT = "current";

/** When a section changed; a click lists its earlier versions by their times. */
export function UpdateVersionMenu({
  threadRef: { environmentId, threadId },
  pageId,
  section,
  shown,
  time,
  onShow,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pageId: SessionUpdateId;
  readonly section: Pick<SessionUpdateSection, "id" | "heading" | "updatedAt">;
  /** The earlier version that stands on the page, or null for the current one. */
  readonly shown: SessionUpdateVersion | null;
  readonly time: (at: string) => string;
  readonly onShow: (version: SessionUpdateVersion | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const load = useAtomCommand(sessionUpdateEnvironment.versions, { reportFailure: false });
  const [versions, setVersions] = useState<readonly SessionUpdateVersion[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const read = async () => {
    setStatus(versions.length === 0 ? gt`Loading…` : null);
    const result = await load({
      environmentId,
      input: { threadId, id: pageId, sectionId: section.id },
    });
    if (result._tag === "Success") {
      setVersions(result.value.versions);
      setStatus(null);
    } else if (!isAtomCommandInterrupted(result)) {
      setStatus(gt`Could not read them: ${{ reason: atomCommandFailureMessage(result, m) }}`);
    }
  };
  return (
    <Menu onOpenChange={(isOpen) => isOpen && void read()}>
      <MenuTrigger
        render={
          <Button
            variant="ghost-muted"
            size="xs"
            aria-label={gt`Versions of ${{ heading: section.heading }}, ${{ time: time(section.updatedAt) }}`}
          />
        }
      >
        <ChevronDownIcon aria-hidden />
        {time(section.updatedAt)}
      </MenuTrigger>
      <MenuPopup align="end">
        {status === null ? null : <MenuItem disabled>{status}</MenuItem>}
        {versions.length === 0 ? null : (
          <MenuGroup>
            <MenuGroupLabel>{gt`Versions of this section`}</MenuGroupLabel>
            <MenuRadioGroup
              value={shown?.writtenAt ?? CURRENT}
              onValueChange={(value: string) =>
                onShow(versions.find(({ writtenAt }) => writtenAt === value) ?? null)
              }
            >
              <MenuRadioItem value={CURRENT}>
                {gt`${{ time: time(section.updatedAt) }}, current`}
              </MenuRadioItem>
              {versions.map(({ writtenAt }) => (
                <MenuRadioItem key={writtenAt} value={writtenAt}>
                  {time(writtenAt)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        )}
      </MenuPopup>
    </Menu>
  );
}
