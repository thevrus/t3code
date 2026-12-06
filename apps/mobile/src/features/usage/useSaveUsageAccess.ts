import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  withProviderUsageAccess,
  type EnvironmentId,
  type ProviderUsageAccess,
  type UsageAccessRequest,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

interface UsageAccessAnswer extends Pick<UsageAccessRequest, "instanceId" | "driver"> {
  readonly environmentId: EnvironmentId;
  readonly access: ProviderUsageAccess;
}

/** Saves whether T3 Code may read each agent's usage. */
export function useSaveUsageAccess() {
  const gt = useGT();
  const mutateProviderInstance = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
    reportDefect: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (answers: readonly UsageAccessAnswer[]) => {
    const configs = answers.map((answer) =>
      appAtomRegistry.get(serverEnvironment.configValueAtom(answer.environmentId)),
    );
    // A save rewrites the instance from its saved settings, so it waits until they have loaded.
    if (configs.some((config) => config === null)) {
      setError(gt`Could not save usage access`);
      return;
    }
    setSaving(true);
    setError(null);
    const results = await Promise.all(
      answers.map((answer, index) =>
        mutateProviderInstance({
          environmentId: answer.environmentId,
          input: {
            patch: {},
            providerInstanceMutation: {
              operation: "upsert",
              instanceId: answer.instanceId,
              instance: withProviderUsageAccess(
                configs[index]?.settings.providerInstances[answer.instanceId],
                answer.driver,
                answer.access,
              ),
            },
          },
        }),
      ),
    );
    setSaving(false);
    const failure = results.find(
      (result) => result._tag === "Failure" && !isAtomCommandInterrupted(result),
    );
    if (failure !== undefined && failure._tag === "Failure") {
      const cause = squashAtomCommandFailure(failure);
      setError(
        cause instanceof Error
          ? (errorDisplayMessage(cause, m) ?? cause.message)
          : gt`Could not save usage access`,
      );
    }
  };
  return { saving, error, save };
}
