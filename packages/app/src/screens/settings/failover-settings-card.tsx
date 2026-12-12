import ArrowDown from "lucide-react-native/icons/arrow-down";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Plus from "lucide-react-native/icons/plus";
import Trash2 from "lucide-react-native/icons/trash";
import { memo, useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { FailoverConfig, FailoverTarget } from "@getpaseo/protocol/messages";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { Switch } from "@/components/ui/switch";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const ThemedArrowUp = withUnistyles(ArrowUp);
const ThemedArrowDown = withUnistyles(ArrowDown);
const ThemedTrash = withUnistyles(Trash2);
const ThemedPlus = withUnistyles(Plus);

const mutedColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const destructiveColor = (theme: Theme) => ({ color: theme.colors.destructive });

const upIcon = <ThemedArrowUp size={ICON_SIZE.sm} uniProps={mutedColor} />;
const downIcon = <ThemedArrowDown size={ICON_SIZE.sm} uniProps={mutedColor} />;
const trashIcon = <ThemedTrash size={ICON_SIZE.sm} uniProps={destructiveColor} />;
const plusIcon = <ThemedPlus size={ICON_SIZE.sm} uniProps={mutedColor} />;

const EMPTY_FAILOVER: FailoverConfig = {};

const FailoverChainRow = memo(function FailoverChainRow({
  item,
  index,
  isFirst,
  isLast,
  disabled,
  onMove,
  onRemove,
}: {
  item: FailoverTarget;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  disabled: boolean;
  onMove: (index: number, delta: -1 | 1) => void;
  onRemove: (id: string) => void;
}) {
  const handleUp = useCallback(() => onMove(index, -1), [index, onMove]);
  const handleDown = useCallback(() => onMove(index, 1), [index, onMove]);
  const handleRemove = useCallback(() => onRemove(item.id), [item.id, onRemove]);

  return (
    <SettingsRow
      label={`${index + 1}. ${item.label || item.provider}`}
      hint={item.model ?? item.provider}
      testID={`failover-chain-${item.id}`}
    >
      <View style={styles.chainControls}>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={upIcon}
          disabled={isFirst || disabled}
          onPress={handleUp}
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={downIcon}
          disabled={isLast || disabled}
          onPress={handleDown}
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={trashIcon}
          disabled={disabled}
          onPress={handleRemove}
        />
      </View>
    </SettingsRow>
  );
});

const AddTargetChip = memo(function AddTargetChip({
  target,
  disabled,
  onAdd,
}: {
  target: FailoverTarget;
  disabled: boolean;
  onAdd: (target: FailoverTarget) => void;
}) {
  const handlePress = useCallback(() => onAdd(target), [onAdd, target]);
  return (
    <Button
      variant="outline"
      size="sm"
      leftIcon={plusIcon}
      disabled={disabled}
      onPress={handlePress}
      testID={`failover-add-${target.id}`}
    >
      {target.label || target.provider}
    </Button>
  );
});

export function FailoverSettingsSection({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "providerFailover");
  const { config, patchConfig } = useDaemonConfig(serverId);
  const { entries: providerEntries } = useProvidersSnapshot(serverId);

  const [minPctDraft, setMinPctDraft] = useState<string | null>(null);
  const [maxAutoDraft, setMaxAutoDraft] = useState<string | null>(null);
  const [resumePromptDraft, setResumePromptDraft] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (nextFailover: FailoverConfig) => {
      const result = await patchConfig({ failover: nextFailover });
      if (!result) {
        throw new Error(t("workspace.terminal.hostDisconnected"));
      }
      return result;
    },
  });

  const failover = config?.failover ?? EMPTY_FAILOVER;
  const enabled = failover.enabled !== false;
  const autoFailover = failover.autoFailover === true;
  const minRemainingPct = failover.minRemainingPct ?? 10;
  const maxConsecutiveAutoFailovers = failover.maxConsecutiveAutoFailovers ?? 2;
  const chain: FailoverTarget[] = useMemo(() => failover.chain ?? [], [failover.chain]);

  const updateFailover = useCallback(
    (partial: Partial<FailoverConfig>) => {
      mutation.mutate({
        ...failover,
        ...partial,
      });
    },
    [failover, mutation],
  );

  const handleToggleEnabled = useCallback(
    (next: boolean) => updateFailover({ enabled: next }),
    [updateFailover],
  );

  const handleToggleAutoFailover = useCallback(
    (next: boolean) => updateFailover({ autoFailover: next }),
    [updateFailover],
  );

  const availableAddableTargets = useMemo(() => {
    const existingKeys = new Set(
      chain.map((item) =>
        item.profileId ? `profile:${item.profileId}` : `provider:${item.provider}`,
      ),
    );
    const items: FailoverTarget[] = [];
    for (const profile of config?.agentProfiles ?? []) {
      const key = `profile:${profile.id}`;
      if (existingKeys.has(key)) continue;
      items.push({
        id: `chain-profile-${profile.id}`,
        label: profile.name,
        profileId: profile.id,
        provider: profile.provider,
        ...(profile.model ? { model: profile.model } : {}),
        ...(profile.modeId ? { modeId: profile.modeId } : {}),
        ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}),
        ...(profile.options ? { options: profile.options } : {}),
      });
    }
    for (const entry of providerEntries ?? []) {
      if (entry.enabled === false) continue;
      const key = `provider:${entry.provider}`;
      if (existingKeys.has(key)) continue;
      items.push({
        id: `chain-provider-${entry.provider}`,
        label: entry.label ?? entry.provider,
        provider: entry.provider,
      });
    }
    return items;
  }, [chain, config?.agentProfiles, providerEntries]);

  const handleAddTarget = useCallback(
    (target: FailoverTarget) => {
      updateFailover({ chain: [...chain, target] });
    },
    [chain, updateFailover],
  );

  const handleRemoveTarget = useCallback(
    (id: string) => {
      updateFailover({ chain: chain.filter((item) => item.id !== id) });
    },
    [chain, updateFailover],
  );

  const handleMoveTarget = useCallback(
    (index: number, delta: -1 | 1) => {
      const targetIndex = index + delta;
      if (targetIndex < 0 || targetIndex >= chain.length) return;
      const next = [...chain];
      const [moved] = next.splice(index, 1);
      if (!moved) return;
      next.splice(targetIndex, 0, moved);
      updateFailover({ chain: next });
    },
    [chain, updateFailover],
  );

  const handleSaveThresholds = useCallback(() => {
    const parsedMin =
      minPctDraft !== null ? Math.max(0, Math.min(100, Number(minPctDraft))) : minRemainingPct;
    const parsedMax =
      maxAutoDraft !== null
        ? Math.max(1, Math.min(10, Math.round(Number(maxAutoDraft))))
        : maxConsecutiveAutoFailovers;
    const nextPrompt =
      resumePromptDraft !== null ? resumePromptDraft.trim() : failover.resumePrompt;

    updateFailover({
      minRemainingPct: Number.isFinite(parsedMin) ? parsedMin : minRemainingPct,
      maxConsecutiveAutoFailovers: Number.isFinite(parsedMax)
        ? parsedMax
        : maxConsecutiveAutoFailovers,
      resumePrompt: nextPrompt || "",
    });
    setMinPctDraft(null);
    setMaxAutoDraft(null);
    setResumePromptDraft(null);
  }, [
    failover.resumePrompt,
    maxAutoDraft,
    maxConsecutiveAutoFailovers,
    minPctDraft,
    minRemainingPct,
    resumePromptDraft,
    updateFailover,
  ]);

  if (!isConnected || !isSupported || !config) return null;

  const hasPendingThresholdEdits =
    minPctDraft !== null || maxAutoDraft !== null || resumePromptDraft !== null;

  return (
    <SettingsSection
      title={t("settings.host.failover.sectionTitle", {
        defaultValue: "AI Takeover & Auto-Failover",
      })}
      testID="host-failover-settings-section"
    >
      <SettingsCard>
        <SettingsRow
          label={t("settings.host.failover.enabled.title", {
            defaultValue: "Assisted 1-click takeover",
          })}
          hint={t("settings.host.failover.enabled.hint", {
            defaultValue:
              "Show 1-click AI takeover controls with live remaining quota when an AI hits its limit or whenever you want to hand off.",
          })}
          error={mutation.error ? mutation.error.message : undefined}
        >
          <Switch
            value={enabled}
            onValueChange={handleToggleEnabled}
            disabled={mutation.isPending}
            testID="failover-enabled-switch"
          />
        </SettingsRow>

        <SettingsRow
          label={t("settings.host.failover.autoFailover.title", {
            defaultValue: "Automatic failover on token/quota exhaustion",
          })}
          hint={t("settings.host.failover.autoFailover.hint", {
            defaultValue:
              "Automatically switch to the next healthy AI in your fallback chain and resume the interrupted task when a provider hits rate limits, quota exhaustion, or expired credentials.",
          })}
        >
          <Switch
            value={autoFailover}
            onValueChange={handleToggleAutoFailover}
            disabled={!enabled || mutation.isPending}
            testID="failover-auto-switch"
          />
        </SettingsRow>

        <SettingsRow
          label={t("settings.host.failover.thresholds.title", {
            defaultValue: "Quota threshold & safety cap",
          })}
          hint={t("settings.host.failover.thresholds.hint", {
            defaultValue:
              "Skip replacement AIs with remaining quota below the minimum %, and stop automatic failover after the consecutive limit.",
          })}
        >
          <View style={styles.thresholdsColumn}>
            <View style={styles.thresholdInputRow}>
              <Text style={styles.inputLabel}>Min remaining %</Text>
              <FormTextInput
                key={`min-${minRemainingPct}`}
                initialValue={String(minRemainingPct)}
                onChangeText={setMinPctDraft}
                keyboardType="numeric"
                style={styles.numberInput}
                testID="failover-min-remaining-input"
              />
              <Text style={styles.inputLabel}>Max auto hops</Text>
              <FormTextInput
                key={`max-${maxConsecutiveAutoFailovers}`}
                initialValue={String(maxConsecutiveAutoFailovers)}
                onChangeText={setMaxAutoDraft}
                keyboardType="numeric"
                style={styles.numberInput}
                testID="failover-max-hops-input"
              />
            </View>
            <FormTextInput
              key={`prompt-${failover.resumePrompt ?? ""}`}
              initialValue={failover.resumePrompt ?? ""}
              onChangeText={setResumePromptDraft}
              placeholder="Optional custom resume instruction on takeover..."
              testID="failover-resume-prompt-input"
            />
            {hasPendingThresholdEdits ? (
              <View style={styles.saveRow}>
                <Button
                  variant="default"
                  size="sm"
                  onPress={handleSaveThresholds}
                  loading={mutation.isPending}
                  testID="failover-save-thresholds"
                >
                  {t("common.actions.save", { defaultValue: "Save" })}
                </Button>
              </View>
            ) : null}
          </View>
        </SettingsRow>

        {chain.map((item, index) => (
          <FailoverChainRow
            key={item.id}
            item={item}
            index={index}
            isFirst={index === 0}
            isLast={index === chain.length - 1}
            disabled={mutation.isPending}
            onMove={handleMoveTarget}
            onRemove={handleRemoveTarget}
          />
        ))}

        <SettingsRow
          label={t("settings.host.failover.chain.title", {
            defaultValue: "Fallback priority chain",
          })}
          hint={
            chain.length > 0
              ? t("settings.host.failover.chain.hint", {
                  defaultValue:
                    "Exorseo tries eligible providers in order above, then falls back to any other ready provider with the highest remaining quota.",
                })
              : t("settings.host.failover.chain.empty", {
                  defaultValue:
                    "No custom order yet — Exorseo will automatically rank all ready profiles and providers by remaining quota.",
                })
          }
        >
          <View style={styles.addChipsRow}>
            {availableAddableTargets.map((target) => (
              <AddTargetChip
                key={target.id}
                target={target}
                disabled={mutation.isPending}
                onAdd={handleAddTarget}
              />
            ))}
          </View>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
}

const styles = StyleSheet.create((theme) => ({
  thresholdsColumn: {
    gap: theme.spacing[2],
    width: "100%",
    maxWidth: 420,
  },
  thresholdInputRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
  inputLabel: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
  numberInput: {
    width: 64,
  },
  saveRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  chainControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[0.5],
  },
  addChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[1.5],
  },
}));
