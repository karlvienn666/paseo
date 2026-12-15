import { useMemo } from "react";
import type { OrchestrationTarget } from "@getpaseo/protocol/messages";
import type { OrchestrationPresetRow } from "@/components/model-browser-panes-view";
import {
  type ProviderSelectorProvider,
  resolveSelectedModelLabel,
} from "@/provider-selection/provider-selection";
import { chatOrchestrationLabel, summarizePreset } from "./model";
import type { OrchestrationPickerControl } from "./use-orchestration-control";

interface ModelLabels {
  selectedModelLabel: string;
  triggerLabel: string;
}

function modelLabelFor(providers: ProviderSelectorProvider[]) {
  return (target: OrchestrationTarget) =>
    target.model
      ? resolveSelectedModelLabel({
          providers,
          selectedProvider: target.provider,
          selectedModel: target.model,
          isLoading: false,
        })
      : target.provider;
}

/** Rows for the picker's Orchestration pane and the model button's label. */
export function useOrchestrationPicker(input: {
  control: OrchestrationPickerControl | undefined;
  providers: ProviderSelectorProvider[];
  modelLabels: ModelLabels;
}): { rows: OrchestrationPresetRow[] | null; labels: ModelLabels } {
  const { control, providers, modelLabels } = input;
  const rows = useMemo(() => {
    if (!control) return null;
    const labelOf = modelLabelFor(providers);
    return control.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      summary: summarizePreset(preset, control.presets, labelOf),
      selected: control.current?.presetId === preset.id,
    }));
  }, [control, providers]);
  const current = control?.current;
  const labels = useMemo(() => {
    if (!current) return modelLabels;
    const text = chatOrchestrationLabel(current, modelLabelFor(providers));
    return { selectedModelLabel: text, triggerLabel: text };
  }, [current, modelLabels, providers]);
  return { rows, labels };
}
