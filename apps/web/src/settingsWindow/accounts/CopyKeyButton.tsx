import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useGT } from "gt-react";

import { resolveProviderInstanceCopyTargets } from "~/components/settings/providerInstanceCopy.logic";
import { canSendSecrets, secretCopySlot } from "~/components/settings/secretCopy.logic";
import {
  copySavedSecrets,
  useSecretCopyCandidates,
} from "~/components/settings/settingsSecretCopy";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  readEnvironment,
  useEnvironmentIdsWithProvider,
  useEnvironments,
} from "~/state/environments";
import { peerLinkEnvironment } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { ButtonControl } from "../ui/controls";

/**
 * Sends one saved key of an account to the user's other machines, after a warning. It shows only
 * while one can take it: connected, linked from here with full access, and with this account.
 */
export function CopyKeyButton({
  environmentId,
  account: { instanceId, driver },
  secret,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly account: {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
  };
  readonly secret:
    | { readonly kind: "providerEnvironment"; readonly name: string }
    | { readonly kind: "providerConfig"; readonly field: string };
  /** What the user knows the key by. */
  readonly label: string;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const having = useEnvironmentIdsWithProvider(instanceId, driver);
  const maySend = useSecretCopyCandidates(environmentId) !== undefined;
  const links = useEnvironmentQuery(
    maySend ? peerLinkEnvironment.names({ environmentId, input: {} }) : null,
  );
  const addAccount = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
  });
  const slot = secretCopySlot({ ...secret, providerInstanceId: instanceId, driver });
  const reachable = new Set(
    (links.data?.links ?? [])
      .filter(({ access = "full-access" }) => access === "full-access")
      .map((link) => link.environmentId),
  );
  const { targets } = resolveProviderInstanceCopyTargets(
    environments.filter(
      (machine) => reachable.has(machine.environmentId) && canSendSecrets(machine.serverConfig),
    ),
    { environmentId, instanceId, driver },
    (id) => having.has(id),
  );
  const takers = targets.filter(({ locks }) =>
    secret.kind === "providerConfig"
      ? locks?.configKeys.has(secret.field) !== true
      : locks?.wholeEnvironment !== true && locks?.environmentNames.has(secret.name) !== true,
  );
  if (!maySend || slot === undefined || takers.length === 0) return null;

  // An agent's first account runs without a saved entry, and a key needs one to land in.
  const addMissing = async (id: EnvironmentId) => {
    const settings = readEnvironment(id)?.serverConfig?.settings;
    if (settings === undefined || settings.providerInstances[instanceId] !== undefined) {
      return false;
    }
    const result = await addAccount({
      environmentId: id,
      input: {
        patch: {},
        providerInstanceMutation: { operation: "upsert", instanceId, instance: { driver } },
      },
    });
    return result._tag === "Success";
  };
  return (
    <SharedTooltipTrigger
      render={
        <ButtonControl
          aria-label={gt`Copy ${{ key: label }} to your other machines`}
          onClick={() =>
            void copySavedSecrets({
              sourceEnvironmentId: environmentId,
              items: [{ slot, label }],
              targets: takers,
              addMissing,
            })
          }
        >
          {gt`Copy to machines`}
        </ButtonControl>
      }
      label={gt`Copies this saved key to your other machines. Asks first.`}
    />
  );
}
