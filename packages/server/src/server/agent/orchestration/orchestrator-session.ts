import {
  getOrchestrationRole,
  getTeamFromLabels,
  ORCHESTRATION_EXECUTOR_LABEL,
  ORCHESTRATION_ROLE_LABEL,
  ORCHESTRATION_TEAM_LABEL,
} from "@getpaseo/protocol/agent-labels";
import type { AgentPromptInput } from "../agent-sdk-types.js";
import { buildOrchestratorBrief } from "./briefs.js";
import { OrchestrationPolicyError } from "./executor-policy.js";

const DISABLED_MESSAGE =
  "Orchestration is turned off on this host. Turn on Settings → Agent tools → Orchestration.";

function requireBrief(labels: Record<string, unknown> | null | undefined): string {
  const team = getTeamFromLabels(labels);
  if (!team) {
    throw new OrchestrationPolicyError("An orchestration chat needs a valid team of models.");
  }
  return buildOrchestratorBrief(team);
}

/**
 * A new orchestrator gets its brief in the system prompt. Returns the system prompt to use, or
 * `undefined` when the agent is not an orchestrator. Throws for a broken team or when
 * orchestration is off, so the chat is refused at creation instead of at its first delegation.
 */
export function orchestratorSystemPrompt(input: {
  labels: Record<string, unknown> | null | undefined;
  systemPrompt: string | undefined;
  /** Settings → Agent tools → Orchestration. Absent means on. */
  enabled?: boolean;
}): string | undefined {
  if (getOrchestrationRole(input.labels) !== "orchestrator") return undefined;
  if (input.enabled === false) throw new OrchestrationPolicyError(DISABLED_MESSAGE);
  const brief = requireBrief(input.labels);
  const own = input.systemPrompt?.trim();
  return own ? `${own}\n\n${brief}` : brief;
}

/**
 * An existing chat switched into orchestration can't change its system prompt mid-session, so
 * the brief rides in front of the next prompt once.
 */
export function withOrchestratorBriefPrefix(prompt: string, brief: string): string {
  return `${brief}\n\n---\n\nThe user's message:\n\n${prompt}`;
}

/** Daemon-only label: `pending` after a chat is switched into orchestration, `sent` after. */
export const ORCHESTRATION_BRIEF_LABEL = "paseo.orchestration.brief";

/**
 * Extends a client label patch that switches an existing chat into orchestration (or to another
 * team): validates the team and marks the brief pending. Switching off clears a pending brief.
 */
export function orchestrationSwitchLabels(input: {
  previousLabels: Record<string, unknown> | null | undefined;
  patch: Record<string, string>;
  enabled?: boolean;
}): Record<string, string> {
  const touchesOrchestration =
    ORCHESTRATION_ROLE_LABEL in input.patch ||
    ORCHESTRATION_TEAM_LABEL in input.patch ||
    ORCHESTRATION_EXECUTOR_LABEL in input.patch;
  if (!touchesOrchestration) return input.patch;
  const next = { ...input.previousLabels, ...input.patch };
  if (getOrchestrationRole(next) !== "orchestrator") {
    return { ...input.patch, [ORCHESTRATION_BRIEF_LABEL]: "" };
  }
  if (input.enabled === false) throw new OrchestrationPolicyError(DISABLED_MESSAGE);
  requireBrief(next);
  const wasOrchestrator = getOrchestrationRole(input.previousLabels) === "orchestrator";
  const teamChanged =
    next[ORCHESTRATION_TEAM_LABEL] !== input.previousLabels?.[ORCHESTRATION_TEAM_LABEL] ||
    next[ORCHESTRATION_EXECUTOR_LABEL] !== input.previousLabels?.[ORCHESTRATION_EXECUTOR_LABEL];
  return wasOrchestrator && !teamChanged
    ? input.patch
    : { ...input.patch, [ORCHESTRATION_BRIEF_LABEL]: "pending" };
}

export interface OrchestratorBriefAgents {
  getAgent(agentId: string): { labels?: Record<string, string> } | null | undefined;
  setLabels(agentId: string, labels: Record<string, string>): Promise<void>;
}

/** Puts a pending brief in front of the prompt once, then marks it sent. */
export async function consumePendingOrchestratorBrief(
  agents: OrchestratorBriefAgents,
  agentId: string,
  prompt: AgentPromptInput,
): Promise<AgentPromptInput> {
  const labels = agents.getAgent(agentId)?.labels;
  if (getOrchestrationRole(labels) !== "orchestrator") return prompt;
  if (labels?.[ORCHESTRATION_BRIEF_LABEL] !== "pending") return prompt;
  const team = getTeamFromLabels(labels);
  if (!team) return prompt;
  await agents.setLabels(agentId, { [ORCHESTRATION_BRIEF_LABEL]: "sent" });
  const brief = buildOrchestratorBrief(team);
  if (typeof prompt === "string") return withOrchestratorBriefPrefix(prompt, brief);
  return [{ type: "text", text: withOrchestratorBriefPrefix("", brief) }, ...prompt];
}
