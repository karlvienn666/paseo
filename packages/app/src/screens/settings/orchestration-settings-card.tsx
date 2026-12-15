import { useCallback } from "react";
import { Alert } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { isOrchestrationEnabled, type OrchestrationConfig } from "@getpaseo/protocol/messages";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";

type OrchestrationSwitch = "enabled" | "autoApproveDelegation" | "quotaFallback";

/**
 * Settings → host → Orchestration: switches only. Presets (models and teams) are created and
 * edited from the chat's model picker (002/D11).
 */
export function OrchestrationSettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "orchestrationPresets");
  const { config, patchConfig } = useDaemonConfig(serverId);

  const mutation = useMutation({
    mutationFn: async (patch: Partial<OrchestrationConfig>) =>
      patchConfig({ orchestration: patch }),
    onError: (error) => {
      Alert.alert(
        t("settings.host.orchestrationTeams.saveFailed"),
        error instanceof Error ? error.message : String(error),
      );
    },
  });
  const setSwitch = useCallback(
    (key: OrchestrationSwitch, value: boolean) => mutation.mutate({ [key]: value }),
    [mutation],
  );
  const handleEnabled = useCallback((value: boolean) => setSwitch("enabled", value), [setSwitch]);
  const handleAutoApprove = useCallback(
    (value: boolean) => setSwitch("autoApproveDelegation", value),
    [setSwitch],
  );
  const handleQuotaFallback = useCallback(
    (value: boolean) => setSwitch("quotaFallback", value),
    [setSwitch],
  );

  if (!isConnected || !isSupported || !config) return null;

  const orchestration = config.orchestration ?? {};
  const enabled = orchestration.enabled !== false;
  // The agent tools switch can block orchestration even when this one is on.
  const blockedByAgentTools = enabled && !isOrchestrationEnabled(config);
  const presetCount = orchestration.presets?.length ?? 0;

  return (
    <SettingsSection
      title={t("settings.host.orchestrationTeams.title")}
      testID="host-orchestration-settings-section"
    >
      <SettingsCard>
        <SettingsRow
          label={t("settings.host.orchestrationTeams.enabled.title")}
          hint={
            blockedByAgentTools
              ? t("settings.host.orchestrationTeams.enabled.blocked")
              : t("settings.host.orchestrationTeams.enabled.hint", { count: presetCount })
          }
        >
          <Switch
            value={enabled}
            onValueChange={handleEnabled}
            disabled={mutation.isPending}
            testID="orchestration-enabled-switch"
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.host.orchestrationTeams.autoApprove.title")}
          hint={t("settings.host.orchestrationTeams.autoApprove.hint")}
        >
          <Switch
            value={orchestration.autoApproveDelegation !== false}
            onValueChange={handleAutoApprove}
            disabled={!enabled || mutation.isPending}
            testID="orchestration-auto-approve-switch"
          />
        </SettingsRow>
        <SettingsRow
          label={t("settings.host.orchestrationTeams.quotaFallback.title")}
          hint={t("settings.host.orchestrationTeams.quotaFallback.hint")}
        >
          <Switch
            value={orchestration.quotaFallback !== false}
            onValueChange={handleQuotaFallback}
            disabled={!enabled || mutation.isPending}
            testID="orchestration-quota-fallback-switch"
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}
