import {
  getOrchestrationRole,
  getTeamFromLabels,
  isTeamPresetMember,
  ORCHESTRATION_ROLE_LABEL,
  type OrchestrationTeam,
  type TeamModelMember,
  teamOrchestratorLabels,
} from "@getpaseo/protocol/agent-labels";
import type { OrchestrationPreset, OrchestrationTarget } from "@getpaseo/protocol/messages";

/**
 * Client hint naming the preset a chat was started from, so the picker can mark it. The daemon
 * never reads it; the team snapshot in `paseo.orchestration.team` is what runs.
 */
export const ORCHESTRATION_PRESET_LABEL = "paseo.orchestration.preset";

/** Label patch that turns orchestration off (the daemon reads an empty role as none). */
export const ORCHESTRATION_OFF_LABELS: Readonly<Record<string, string>> = Object.freeze({
  [ORCHESTRATION_ROLE_LABEL]: "",
  [ORCHESTRATION_PRESET_LABEL]: "",
});

/** What the model button and picker need to know about a chat's orchestration. */
export interface ChatOrchestration {
  presetId: string | null;
  /** Team name for the button, e.g. "Full-stack team". Null for a 001 single-executor chat. */
  name: string | null;
  team: OrchestrationTeam;
}

export function readChatOrchestration(
  labels: Record<string, unknown> | null | undefined,
): ChatOrchestration | null {
  if (getOrchestrationRole(labels) !== "orchestrator") return null;
  const team = getTeamFromLabels(labels);
  if (!team) return null;
  const presetId = labels?.[ORCHESTRATION_PRESET_LABEL];
  return {
    presetId: typeof presetId === "string" && presetId ? presetId : null,
    name: team.name ?? null,
    team,
  };
}

function modelMember(member: OrchestrationPreset["members"][number]): TeamModelMember | null {
  if (member.kind !== "model" || !member.provider || !member.model) return null;
  return {
    provider: member.provider,
    model: member.model,
    ...(member.thinkingOptionId ? { thinkingOptionId: member.thinkingOptionId } : {}),
    ...(member.note?.trim() ? { note: member.note.trim() } : {}),
  };
}

function targetOf(target: OrchestrationTarget): OrchestrationTarget & { model: string } {
  return { ...target, model: target.model ?? "" };
}

/**
 * The team snapshot a chat carries. Nested presets contribute their own orchestrator and model
 * members only, which is the depth-2 limit.
 */
export function buildTeamFromPreset(
  preset: OrchestrationPreset,
  presets: readonly OrchestrationPreset[],
): OrchestrationTeam {
  const members: OrchestrationTeam["members"] = [];
  for (const member of preset.members) {
    if (member.kind === "model") {
      const model = modelMember(member);
      if (model) members.push(model);
      continue;
    }
    const nested = presets.find((entry) => entry.id === member.presetId);
    if (!nested || nested.id === preset.id) continue;
    const nestedMembers = nested.members.map(modelMember).filter((entry) => entry !== null);
    if (nestedMembers.length === 0 || !nested.orchestrator.model) continue;
    members.push({
      preset: {
        name: nested.name,
        orchestrator: targetOf(nested.orchestrator),
        members: nestedMembers,
      },
      ...(member.note?.trim() ? { note: member.note.trim() } : {}),
    });
  }
  return { name: preset.name, members };
}

export function presetLabels(
  preset: OrchestrationPreset,
  presets: readonly OrchestrationPreset[],
): Record<string, string> {
  return {
    ...teamOrchestratorLabels(buildTeamFromPreset(preset, presets)),
    [ORCHESTRATION_PRESET_LABEL]: preset.id,
  };
}

export type PresetError =
  | "errorName"
  | "errorOrchestrator"
  | "errorMembers"
  | "errorNesting"
  | "errorSelf";

/** The first reason a preset can't be saved, as an i18n key under modelSelector.orchestration. */
export function validatePreset(
  preset: OrchestrationPreset,
  presets: readonly OrchestrationPreset[],
): PresetError | null {
  if (!preset.name.trim()) return "errorName";
  if (!preset.orchestrator.provider || !preset.orchestrator.model) return "errorOrchestrator";
  const hasModel = preset.members.some((member) => modelMember(member) !== null);
  const presetMembers = preset.members.filter((member) => member.kind === "preset");
  if (!hasModel && presetMembers.length === 0) return "errorMembers";
  for (const member of presetMembers) {
    if (member.presetId === preset.id) return "errorSelf";
    const nested = presets.find((entry) => entry.id === member.presetId);
    if (nested?.members.some((entry) => entry.kind === "preset")) return "errorNesting";
  }
  // This preset is itself nested somewhere: it may not hold orchestrations.
  const usedAsMember = presets.some(
    (entry) =>
      entry.id !== preset.id &&
      entry.members.some((member) => member.kind === "preset" && member.presetId === preset.id),
  );
  if (usedAsMember && presetMembers.length > 0) return "errorNesting";
  return null;
}

/** "Opus 5.5 → Sol, Neon, ✦ Frontend" */
export function summarizePreset(
  preset: OrchestrationPreset,
  presets: readonly OrchestrationPreset[],
  labelOf: (target: OrchestrationTarget) => string,
): string {
  const members = preset.members.map((member) => {
    if (member.kind === "preset") {
      return `✦ ${presets.find((entry) => entry.id === member.presetId)?.name ?? "?"}`;
    }
    return member.provider ? labelOf({ provider: member.provider, model: member.model }) : "?";
  });
  return `${labelOf(preset.orchestrator)} → ${members.join(", ")}`;
}

/** Short trigger text for the model button. */
export function chatOrchestrationLabel(
  chat: ChatOrchestration,
  labelOf: (target: OrchestrationTarget) => string,
): string {
  if (chat.name) return `✦ ${chat.name}`;
  const first = chat.team.members[0];
  return first && !isTeamPresetMember(first) ? `✦ → ${labelOf(first)}` : "✦";
}

export function newPresetId(): string {
  return `orch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
