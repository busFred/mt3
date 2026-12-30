import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { SettingsSecretCopySlot } from "@t3tools/contracts/settingsSecretCopy";
import { canonicalAddress } from "@t3tools/shared/url";
import { useGT } from "gt-react";

import { resolveProviderInstanceCopyTargets } from "~/components/settings/providerInstanceCopy.logic";
import {
  canSendSecrets,
  secretCopySlot,
  type SecretCopyTarget,
} from "~/components/settings/secretCopy.logic";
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

/** The machines a saved key can go to: connected, and linked from here with full access. */
function useKeyMachines(environmentId: EnvironmentId) {
  const { environments } = useEnvironments();
  const maySend = useSecretCopyCandidates(environmentId) !== undefined;
  const links = useEnvironmentQuery(
    maySend ? peerLinkEnvironment.names({ environmentId, input: {} }) : null,
  );
  if (!maySend) return [];
  const reachable = new Set(
    (links.data?.links ?? [])
      .filter(({ access = "full-access" }) => access === "full-access")
      .map((link) => link.environmentId),
  );
  return environments.filter(
    (machine) =>
      machine.environmentId !== environmentId &&
      machine.connection.phase === "connected" &&
      reachable.has(machine.environmentId) &&
      canSendSecrets(machine.serverConfig),
  );
}

/** Sends one saved key to these machines, after a warning. Not there while none can take it. */
function CopyButton({
  environmentId,
  slot,
  label,
  targets,
  addMissing,
}: {
  readonly environmentId: EnvironmentId;
  readonly slot: SettingsSecretCopySlot | undefined;
  readonly label: string;
  readonly targets: ReadonlyArray<SecretCopyTarget>;
  readonly addMissing?: (target: EnvironmentId) => Promise<boolean>;
}) {
  const gt = useGT();
  if (slot === undefined || targets.length === 0) return null;
  return (
    <SharedTooltipTrigger
      render={
        <ButtonControl
          aria-label={gt`Copy ${{ key: label }} to your other machines`}
          onClick={() =>
            void copySavedSecrets({
              sourceEnvironmentId: environmentId,
              items: [{ slot, label }],
              targets,
              ...(addMissing ? { addMissing } : {}),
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

/** For the key of a text model, on the machines that have the same one at the same address. */
export function CopyTextModelKeyButton({
  environmentId,
  id,
  baseUrl,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: ProviderInstanceId;
  readonly baseUrl: string;
  readonly label: string;
}) {
  const targets = useKeyMachines(environmentId).filter(({ serverConfig }) => {
    const there = serverConfig?.settings.textGenerators[id];
    return there && canonicalAddress(there.baseUrl) === canonicalAddress(baseUrl);
  });
  const slot = secretCopySlot({ kind: "textGenerator", textGeneratorId: id, field: "apiKey" });
  return <CopyButton environmentId={environmentId} slot={slot} label={label} targets={targets} />;
}

/** For a saved key of an account, on the machines that have the same account. */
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
  const machines = useKeyMachines(environmentId);
  const having = useEnvironmentIdsWithProvider(instanceId, driver);
  const addAccount = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
  });
  const slot = secretCopySlot({ ...secret, providerInstanceId: instanceId, driver });
  const { targets } = resolveProviderInstanceCopyTargets(
    machines,
    { environmentId, instanceId, driver },
    (id) => having.has(id),
  );
  const takers = targets.filter(({ locks }) =>
    secret.kind === "providerConfig"
      ? locks?.configKeys.has(secret.field) !== true
      : locks?.wholeEnvironment !== true && locks?.environmentNames.has(secret.name) !== true,
  );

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
    <CopyButton
      environmentId={environmentId}
      slot={slot}
      label={label}
      targets={takers}
      addMissing={addMissing}
    />
  );
}
