import { RegistryContext } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useGT, useMessages } from "gt-react";
import { useContext, useRef, useState } from "react";

import {
  EMPTY_SERVER_PROVIDERS,
  latestProviderCheckedAt,
  providerManualRefreshStampAtom,
  serverEnvironment,
} from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

/** Checks the agents of machines again and rereads their model lists, for all or for one account. */
export function useProviderRefresh() {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const refreshOne = async (environmentId: EnvironmentId, instanceId?: ProviderInstanceId) => {
    const result = await refreshProviders({
      environmentId,
      input: { ...(instanceId && { instanceId }), refreshModels: true, reloadSecrets: true },
    });
    if (result._tag === "Success") {
      if (instanceId !== undefined) return;
      registry.set(providerManualRefreshStampAtom(environmentId), {
        refreshedAt: new Date().toISOString(),
        serverCheckedAt: latestProviderCheckedAt(
          registry.get(serverEnvironment.providersValueAtom(environmentId)) ??
            EMPTY_SERVER_PROVIDERS,
        ),
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not refresh providers`,
        description:
          error instanceof Error
            ? (errorDisplayMessage(error, m) ?? error.message)
            : gt`The environment did not answer.`,
      });
    }
  };

  const refresh = async (
    environmentIds: ReadonlyArray<EnvironmentId>,
    instanceId?: ProviderInstanceId,
  ) => {
    const allowed = environmentIds.filter((id) =>
      readEnvironmentScope(id, AuthOrchestrationReadScope),
    );
    if (refreshingRef.current || allowed.length === 0) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    await Promise.all(allowed.map((id) => refreshOne(id, instanceId)));
    refreshingRef.current = false;
    setIsRefreshing(false);
  };

  return { isRefreshing, refresh };
}
