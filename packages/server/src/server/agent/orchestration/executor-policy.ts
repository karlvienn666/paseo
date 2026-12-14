import {
  executorLabels,
  getOrchestrationDepth,
  getOrchestrationRole,
  getTeamFromLabels,
  isTeamPresetMember,
  MAX_ORCHESTRATION_DEPTH,
  ORCHESTRATION_TEAM_LABEL,
  type OrchestrationTeam,
  type TeamModelMember,
  type TeamPresetMember,
  teamOrchestratorLabels,
} from "@getpaseo/protocol/agent-labels";
import type { AgentMode } from "../agent-sdk-types.js";
import { buildOrchestratorBrief, EXECUTOR_BRIEF, TEAM_PROVIDER_PREFIX } from "./briefs.js";

export class OrchestrationPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrchestrationPolicyError";
  }
}

export interface OrchestrationCreateRequest {
  /** `provider/model`, or `team/<preset name>` for a nested orchestration member. */
  provider: string;
  modeId?: string;
  thinkingOptionId?: string;
  /** The system prompt the orchestrator passed for the child, if any. */
  systemPrompt?: string;
}

/** Which team member a create_agent call resolves to, before modes are known. */
export type OrchestrationTarget =
  | { kind: "normal" }
  | { kind: "executor"; member: TeamModelMember }
  | { kind: "nested"; member: TeamPresetMember };

export type OrchestrationCreateResolution =
  | { kind: "normal" }
  | {
      kind: "executor" | "nested";
      provider: string;
      workspaceId: string | undefined;
      thinkingOptionId?: string;
      modeId?: string;
      labels: Record<string, string>;
      systemPrompt: string;
    };

function memberKey(member: TeamModelMember): string {
  return `${member.provider}/${member.model}`;
}

function describeTeam(team: OrchestrationTeam): string {
  return team.members
    .map((member) =>
      isTeamPresetMember(member)
        ? `${TEAM_PROVIDER_PREFIX}${member.preset.name}`
        : memberKey(member),
    )
    .join(", ");
}

/**
 * Picks the team member a create_agent call targets. Orchestrators may only use their team;
 * executors create nothing. A 001-style chat (one executor label, no team label) keeps 001
 * behavior: its executor takes every step whatever was requested.
 */
export function resolveOrchestrationTarget(input: {
  callerLabels: Record<string, unknown> | null | undefined;
  requestedProvider: string;
  /** False when a model member is known to be out of quota. Unknown counts as available. */
  isAvailable: (member: TeamModelMember) => boolean;
}): OrchestrationTarget {
  const role = getOrchestrationRole(input.callerLabels);
  if (role === null) return { kind: "normal" };
  if (role === "executor") {
    throw new OrchestrationPolicyError(
      "Executors cannot create agents. Finish your step and report back to the orchestrator.",
    );
  }
  const team = getTeamFromLabels(input.callerLabels);
  if (!team) {
    throw new OrchestrationPolicyError(
      "This orchestration chat has no valid team. Ask the user to pick an orchestration in the model picker.",
    );
  }

  const requested = input.requestedProvider.trim();
  if (requested.startsWith(TEAM_PROVIDER_PREFIX)) {
    const name = requested.slice(TEAM_PROVIDER_PREFIX.length).trim();
    const nested = team.members.find(
      (member): member is TeamPresetMember =>
        isTeamPresetMember(member) && member.preset.name === name,
    );
    if (!nested) {
      throw new OrchestrationPolicyError(
        `"${requested}" is not on your team. Use one of: ${describeTeam(team)}.`,
      );
    }
    if (getOrchestrationDepth(input.callerLabels) >= MAX_ORCHESTRATION_DEPTH) {
      throw new OrchestrationPolicyError("Orchestrations cannot nest deeper than two levels.");
    }
    return { kind: "nested", member: nested };
  }

  const models = team.members.filter(
    (member): member is TeamModelMember => !isTeamPresetMember(member),
  );
  const legacySingle = input.callerLabels?.[ORCHESTRATION_TEAM_LABEL] === undefined;
  const chosen = legacySingle
    ? models[0]
    : models.find((member) => memberKey(member) === requested);
  if (!chosen) {
    throw new OrchestrationPolicyError(
      `"${requested}" is not on your team. Use one of: ${describeTeam(team)}.`,
    );
  }
  if (input.isAvailable(chosen)) return { kind: "executor", member: chosen };
  // No silent handover: the orchestrator decides who takes the step (002/D14).
  const available = models.filter((member) => input.isAvailable(member)).map(memberKey);
  if (available.length > 0) {
    throw new OrchestrationPolicyError(
      `${memberKey(chosen)} is out of quota. Delegate this step to a team member that still has quota: ${available.join(", ")}.`,
    );
  }
  throw new OrchestrationPolicyError(
    "Every team member is out of quota. Do this step yourself: you may edit files for it. Tell the user in your summary that you did it because the team was out of quota.",
  );
}

export interface BuildOrchestrationCreateInput {
  target: Exclude<OrchestrationTarget, { kind: "normal" }>;
  callerWorkspaceId: string | undefined;
  requested: Pick<OrchestrationCreateRequest, "modeId" | "systemPrompt">;
  /** Modes of the provider the child will run on; empty when it has none. */
  modes: readonly AgentMode[];
}

/** Turns the chosen member into create_agent overrides: model, workspace, mode, labels, brief. */
export function buildOrchestrationCreate(
  input: BuildOrchestrationCreateInput,
): Exclude<OrchestrationCreateResolution, { kind: "normal" }> {
  const modeId = pickEditableModeId(input.modes, input.requested.modeId);
  const own = input.requested.systemPrompt?.trim();
  const withOwn = (brief: string) => (own ? `${own}\n\n${brief}` : brief);

  if (input.target.kind === "nested") {
    const preset = input.target.member.preset;
    const team: OrchestrationTeam = { name: preset.name, members: preset.members };
    return {
      kind: "nested",
      provider: `${preset.orchestrator.provider}/${preset.orchestrator.model}`,
      workspaceId: input.callerWorkspaceId,
      ...(preset.orchestrator.thinkingOptionId
        ? { thinkingOptionId: preset.orchestrator.thinkingOptionId }
        : {}),
      ...(modeId ? { modeId } : {}),
      labels: teamOrchestratorLabels(team, MAX_ORCHESTRATION_DEPTH),
      systemPrompt: withOwn(buildOrchestratorBrief(team)),
    };
  }

  const { member } = input.target;
  return {
    kind: "executor",
    provider: memberKey(member),
    workspaceId: input.callerWorkspaceId,
    ...(member.thinkingOptionId ? { thinkingOptionId: member.thinkingOptionId } : {}),
    ...(modeId ? { modeId } : {}),
    labels: executorLabels(),
    // The brief lives in the system prompt so the executor's chat shows only its step.
    systemPrompt: withOwn(EXECUTOR_BRIEF),
  };
}

/** Provider + model a resolved target runs on, for looking up its modes. */
export function orchestrationTargetProvider(
  target: Exclude<OrchestrationTarget, { kind: "normal" }>,
): string {
  return target.kind === "nested"
    ? target.member.preset.orchestrator.provider
    : target.member.provider;
}

// Delegated agents must be able to work, and must not stall on approvals the user never sees:
// keep a requested non-planning mode the provider has, else its first "moderate" mode.
function pickEditableModeId(
  modes: readonly AgentMode[],
  requestedModeId: string | undefined,
): string | undefined {
  if (modes.length === 0) return undefined;
  const requested = modes.find((mode) => mode.id === requestedModeId);
  if (requested && requested.permissionTier !== "planning") return requested.id;
  return (
    modes.find((mode) => mode.permissionTier === "moderate")?.id ??
    modes.find((mode) => mode.permissionTier !== "planning")?.id
  );
}
