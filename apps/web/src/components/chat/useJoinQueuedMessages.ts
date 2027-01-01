import { useAtomValue } from "@effect/atom-react";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { JoinQueuedMessages } from "@t3tools/contracts/settings";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { setWhereItApplies } from "../../settingsWindow/everywhere/everywhereStore";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";

interface JoinChoice {
  readonly value: JoinQueuedMessages;
  readonly canChange: boolean;
  readonly set: (value: JoinQueuedMessages) => void;
}

/** How waiting messages go out on this machine; null on a server without the setting. */
export function useJoinQueuedMessages(environmentId: EnvironmentId): JoinChoice | null {
  const isKnown = useAtomValue(
    environmentPresentations.serverConfigsAtom,
    (configs) => configs.get(environmentId)?.environment.capabilities.queueJoin === true,
  );
  const value = useEnvironmentSettings(environmentId, (settings) => settings.joinQueuedMessages);
  const canChange = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateMachine = useUpdateEnvironmentSettings(environmentId);
  if (!isKnown) return null;
  return {
    value,
    canChange,
    set: (next) => {
      // Someone else's machine has no part in what this person sets everywhere.
      if (!setWhereItApplies(environmentId, "joinQueuedMessages", next))
        updateMachine({ joinQueuedMessages: next });
    },
  };
}
