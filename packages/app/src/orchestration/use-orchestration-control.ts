import { useCallback, useMemo } from "react";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { isOrchestrationEnabled, type OrchestrationPreset } from "@getpaseo/protocol/messages";
import { useDaemonConfig } from "@/hooks/use-daemon-config";
import { useHostFeature } from "@/runtime/host-features";
import { orchestrationDraftKey, useOrchestrationDraftStore } from "./draft-store";
import {
  type ChatOrchestration,
  ORCHESTRATION_OFF_LABELS,
  presetLabels,
  readChatOrchestration,
} from "./model";

type SelectProviderAndModel = (
  provider: string,
  modelId: string,
  thinkingOptionId?: string,
) => unknown;

/** What a model picker needs to offer orchestration presets. Absent when unavailable. */
export interface OrchestrationPickerControl {
  presets: readonly OrchestrationPreset[];
  /** The chat's current orchestration, or null for a normal chat. */
  current: ChatOrchestration | null;
  onSelectPreset: (presetId: string) => void;
  onSavePreset: (preset: OrchestrationPreset) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
  onTurnOff: () => void;
}

/**
 * Host presets and availability: offered only when the host supports presets and Settings →
 * Agent tools → Orchestration is on (D10). The config query updates when settings change.
 */
function useHostOrchestration(serverId: string | null) {
  const supported = useHostFeature(serverId, "orchestrationPresets");
  const { config, patchConfig } = useDaemonConfig(supported ? serverId : null);
  const enabled =
    supported && config !== null && config !== undefined && isOrchestrationEnabled(config);
  const presets = useMemo(() => config?.orchestration?.presets ?? [], [config?.orchestration]);
  const savePresets = useCallback(
    async (next: OrchestrationPreset[]) => {
      await patchConfig({ orchestration: { presets: next } });
    },
    [patchConfig],
  );
  const onSavePreset = useCallback(
    async (preset: OrchestrationPreset) => {
      const exists = presets.some((entry) => entry.id === preset.id);
      await savePresets(
        exists
          ? presets.map((entry) => (entry.id === preset.id ? preset : entry))
          : [...presets, preset],
      );
    },
    [presets, savePresets],
  );
  const onDeletePreset = useCallback(
    async (presetId: string) => {
      // Drop the preset and any team slot that pointed at it.
      const next: OrchestrationPreset[] = [];
      for (const entry of presets) {
        if (entry.id === presetId) continue;
        const members = entry.members.filter(
          (member) => !(member.kind === "preset" && member.presetId === presetId),
        );
        next.push(members.length === entry.members.length ? entry : { ...entry, members });
      }
      await savePresets(next);
    },
    [presets, savePresets],
  );
  return useMemo(
    () => ({ enabled, presets, onSavePreset, onDeletePreset }),
    [enabled, onDeletePreset, onSavePreset, presets],
  );
}

async function applyLivePreset(input: {
  client: DaemonClient;
  agentId: string;
  preset: OrchestrationPreset;
  presets: readonly OrchestrationPreset[];
  selectProviderAndModel: SelectProviderAndModel;
}): Promise<void> {
  // Labels first: the daemon queues the orchestrator brief before the model switch lands.
  await input.client.updateAgent(input.agentId, {
    labels: presetLabels(input.preset, input.presets),
  });
  const { provider, model } = input.preset.orchestrator;
  if (model)
    input.selectProviderAndModel(provider, model, input.preset.orchestrator.thinkingOptionId);
}

/** Orchestration for a live chat: its team lives in the agent's labels. */
export function useLiveOrchestrationControl(input: {
  serverId: string;
  agentId: string;
  client: DaemonClient | null;
  labels: Record<string, string> | undefined;
  selectProviderAndModel: SelectProviderAndModel;
  onError: (error: unknown) => void;
}): OrchestrationPickerControl | undefined {
  const host = useHostOrchestration(input.serverId);
  const { agentId, client, labels, selectProviderAndModel, onError } = input;
  const current = useMemo(() => readChatOrchestration(labels), [labels]);
  return useMemo(() => {
    if (!host.enabled || !client) return undefined;
    return {
      presets: host.presets,
      current,
      onSelectPreset: (presetId: string) => {
        const preset = host.presets.find((entry) => entry.id === presetId);
        if (!preset) return;
        applyLivePreset({
          client,
          agentId,
          preset,
          presets: host.presets,
          selectProviderAndModel,
        }).catch(onError);
      },
      onSavePreset: host.onSavePreset,
      onDeletePreset: host.onDeletePreset,
      onTurnOff: () => {
        client.updateAgent(agentId, { labels: { ...ORCHESTRATION_OFF_LABELS } }).catch(onError);
      },
    };
  }, [agentId, client, current, host, onError, selectProviderAndModel]);
}

/** Orchestration for a draft chat: its labels wait in the draft store until the agent exists. */
export function useDraftOrchestrationControl(input: {
  serverId: string | null | undefined;
  draftId: string | null | undefined;
  selectProviderAndModel: SelectProviderAndModel;
}): OrchestrationPickerControl | undefined {
  const serverId = input.serverId ?? null;
  const host = useHostOrchestration(serverId);
  const key = serverId && input.draftId ? orchestrationDraftKey(serverId, input.draftId) : null;
  const draftLabels = useOrchestrationDraftStore((state) => (key ? state.labels[key] : undefined));
  const setLabels = useOrchestrationDraftStore((state) => state.setLabels);
  const current = useMemo(() => readChatOrchestration(draftLabels), [draftLabels]);
  const { selectProviderAndModel } = input;
  return useMemo(() => {
    if (!host.enabled || !key) return undefined;
    return {
      presets: host.presets,
      current,
      onSelectPreset: (presetId: string) => {
        const preset = host.presets.find((entry) => entry.id === presetId);
        if (!preset) return;
        setLabels(key, presetLabels(preset, host.presets));
        const { provider, model } = preset.orchestrator;
        if (model) selectProviderAndModel(provider, model, preset.orchestrator.thinkingOptionId);
      },
      onSavePreset: host.onSavePreset,
      onDeletePreset: host.onDeletePreset,
      onTurnOff: () => setLabels(key, null),
    };
  }, [current, host, key, selectProviderAndModel, setLabels]);
}
