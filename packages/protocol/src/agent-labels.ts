import type { AgentAddress } from "./addresses.js";
export const PARENT_SERVER_ID_LABEL = "paseo.parent-server-id";
export const PARENT_AGENT_ID_LABEL = "paseo.parent-agent-id";
const OPEN_AGENT_TAB_LABEL_PREFIX = "paseo.open-agent-tab.";

export function getOpenAgentTabLabel(clientId: string): string {
  return `${OPEN_AGENT_TAB_LABEL_PREFIX}${clientId}`;
}

export function isOpenAgentTabLabel(label: string): boolean {
  return label.startsWith(OPEN_AGENT_TAB_LABEL_PREFIX);
}

export interface AgentLabelSource {
  labels?: Record<string, unknown> | null;
}

export function getParentAgentIdFromLabels(labels: Record<string, unknown> | null | undefined) {
  const parentAgentId = labels?.[PARENT_AGENT_ID_LABEL];
  return typeof parentAgentId === "string" && parentAgentId.trim().length > 0
    ? parentAgentId.trim()
    : null;
}

export function isDelegatedAgent(agent: AgentLabelSource): boolean {
  return getParentAgentIdFromLabels(agent.labels) !== null;
}

export function hasOpenAgentTab(labels: Record<string, unknown> | null | undefined): boolean {
  return Object.entries(labels ?? {}).some(
    ([label, value]) => isOpenAgentTabLabel(label) && value === "true",
  );
}

// Absent parent server label means the same host.
export function getParentAddressFromLabels(
  labels: Record<string, unknown> | null | undefined,
  serverId: string,
): AgentAddress | null {
  const agentId = getParentAgentIdFromLabels(labels);
  if (!agentId) return null;
  const parentServerId = labels?.[PARENT_SERVER_ID_LABEL];
  return {
    serverId:
      typeof parentServerId === "string" && parentServerId.trim()
        ? parentServerId.trim()
        : serverId,
    agentId,
  };
}
export function parentAddressLabels(parent: AgentAddress): Record<string, string> {
  return { [PARENT_AGENT_ID_LABEL]: parent.agentId, [PARENT_SERVER_ID_LABEL]: parent.serverId };
}

// Orchestration: an orchestrator agent delegates work to executor agents on a fixed model.
// Both labels are reserved (`paseo.*`), so agents cannot rewrite their own role or executor.
export const ORCHESTRATION_ROLE_LABEL = "paseo.orchestration.role";
export const ORCHESTRATION_EXECUTOR_LABEL = "paseo.orchestration.executor";

export type OrchestrationRole = "orchestrator" | "executor";

export interface ExecutorTarget {
  provider: string;
  model?: string;
  thinkingOptionId?: string;
}

export function getOrchestrationRole(
  labels: Record<string, unknown> | null | undefined,
): OrchestrationRole | null {
  const role = labels?.[ORCHESTRATION_ROLE_LABEL];
  return role === "orchestrator" || role === "executor" ? role : null;
}

// JSON, not "provider/model": model ids can contain slashes.
export function formatExecutorTarget(target: ExecutorTarget): string {
  return JSON.stringify({
    provider: target.provider,
    ...(target.model ? { model: target.model } : {}),
    ...(target.thinkingOptionId ? { thinkingOptionId: target.thinkingOptionId } : {}),
  });
}

function optionalString(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function parseExecutorTarget(value: unknown): ExecutorTarget | null {
  if (typeof value !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.provider !== "string" || record.provider.trim().length === 0) return null;
  const model = optionalString(record.model);
  const thinkingOptionId = optionalString(record.thinkingOptionId);
  if (model === null || thinkingOptionId === null) return null;
  return {
    provider: record.provider,
    ...(model ? { model } : {}),
    ...(thinkingOptionId ? { thinkingOptionId } : {}),
  };
}

export function getExecutorTargetFromLabels(
  labels: Record<string, unknown> | null | undefined,
): ExecutorTarget | null {
  return parseExecutorTarget(labels?.[ORCHESTRATION_EXECUTOR_LABEL]);
}

export function orchestratorLabels(executor: ExecutorTarget): Record<string, string> {
  return {
    [ORCHESTRATION_ROLE_LABEL]: "orchestrator",
    [ORCHESTRATION_EXECUTOR_LABEL]: formatExecutorTarget(executor),
  };
}

export function executorLabels(): Record<string, string> {
  return { [ORCHESTRATION_ROLE_LABEL]: "executor" };
}

// Orchestration teams (presets): the chat carries a snapshot of its team, so running chats don't
// change when a preset is edited and the daemon needs no config lookup while delegating.
export const ORCHESTRATION_TEAM_LABEL = "paseo.orchestration.team";
export const ORCHESTRATION_DEPTH_LABEL = "paseo.orchestration.depth";
/** Orchestrators may nest one level: a top-level orchestrator (1) and a team-member orchestrator (2). */
export const MAX_ORCHESTRATION_DEPTH = 2;

export interface TeamModelMember extends ExecutorTarget {
  model: string;
  note?: string;
}

export interface TeamPresetMember {
  preset: {
    name: string;
    orchestrator: ExecutorTarget;
    members: TeamModelMember[];
  };
  note?: string;
}

export type TeamMember = TeamModelMember | TeamPresetMember;

export interface OrchestrationTeam {
  name?: string;
  members: TeamMember[];
}

export function isTeamPresetMember(member: TeamMember): member is TeamPresetMember {
  return "preset" in member;
}

function parseModelMember(value: unknown): TeamModelMember | null {
  const target = parseExecutorTarget(JSON.stringify(value ?? null));
  if (!target?.model) return null;
  const note = (value as { note?: unknown }).note;
  if (note !== undefined && typeof note !== "string") return null;
  return { ...target, model: target.model, ...(note ? { note } : {}) };
}

function parseMember(value: unknown, allowPresets: boolean): TeamMember | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (!("preset" in record)) return parseModelMember(record);
  if (!allowPresets) return null;
  const preset = record.preset as Record<string, unknown> | null;
  if (!preset || typeof preset.name !== "string" || !preset.name.trim()) return null;
  const orchestrator = parseExecutorTarget(JSON.stringify(preset.orchestrator ?? null));
  if (!orchestrator?.model || !Array.isArray(preset.members)) return null;
  const members = preset.members.map(parseModelMember);
  if (members.length === 0 || members.some((member) => member === null)) return null;
  const note = record.note;
  if (note !== undefined && typeof note !== "string") return null;
  return {
    preset: { name: preset.name, orchestrator, members: members as TeamModelMember[] },
    ...(note ? { note } : {}),
  };
}

export function parseOrchestrationTeam(value: unknown, depth = 1): OrchestrationTeam | null {
  if (typeof value !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.members) || record.members.length === 0) return null;
  const allowPresets = depth < MAX_ORCHESTRATION_DEPTH;
  const members = record.members.map((member) => parseMember(member, allowPresets));
  if (members.some((member) => member === null)) return null;
  return {
    ...(typeof record.name === "string" && record.name ? { name: record.name } : {}),
    members: members as TeamMember[],
  };
}

export function formatOrchestrationTeam(team: OrchestrationTeam): string {
  return JSON.stringify(team);
}

export function getOrchestrationDepth(labels: Record<string, unknown> | null | undefined): number {
  const depth = Number(labels?.[ORCHESTRATION_DEPTH_LABEL]);
  return depth === 2 ? 2 : 1;
}

/** The chat's team: the team label, else a one-member team from the 001 executor label. */
export function getTeamFromLabels(
  labels: Record<string, unknown> | null | undefined,
): OrchestrationTeam | null {
  if (labels?.[ORCHESTRATION_TEAM_LABEL] !== undefined) {
    return parseOrchestrationTeam(labels[ORCHESTRATION_TEAM_LABEL], getOrchestrationDepth(labels));
  }
  const executor = getExecutorTargetFromLabels(labels);
  if (!executor?.model) return null;
  return { members: [{ ...executor, model: executor.model }] };
}

export function teamOrchestratorLabels(team: OrchestrationTeam, depth = 1): Record<string, string> {
  return {
    [ORCHESTRATION_ROLE_LABEL]: "orchestrator",
    [ORCHESTRATION_TEAM_LABEL]: formatOrchestrationTeam(team),
    ...(depth > 1 ? { [ORCHESTRATION_DEPTH_LABEL]: String(depth) } : {}),
  };
}
