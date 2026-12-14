import { z } from "zod";

/** One model choice for an orchestration role. Mirrors `ExecutorTarget` in agent-labels. */
export const OrchestrationTargetSchema = z.object({
  provider: z.string().min(1),
  model: z.string().optional(),
  thinkingOptionId: z.string().optional(),
});

/** A team member: a model, or another preset (nesting), each with a "use for" note. */
export const OrchestrationPresetMemberSchema = z.object({
  kind: z.enum(["model", "preset"]),
  provider: z.string().optional(),
  model: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  presetId: z.string().optional(),
  note: z.string().optional(),
});

export const OrchestrationPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  orchestrator: OrchestrationTargetSchema,
  members: z.array(OrchestrationPresetMemberSchema),
});

/** Host-wide orchestration settings (Settings → Orchestration) and saved presets. */
export const OrchestrationConfigSchema = z.object({
  /** Off hides orchestration and refuses orchestration chats. Absent means on. */
  enabled: z.boolean().optional(),
  /** Orchestrators approve their team's Paseo tool requests themselves. Absent means on. */
  autoApproveDelegation: z.boolean().optional(),
  /** An out-of-quota member hands the step to the next available one. Absent means on. */
  quotaFallback: z.boolean().optional(),
  orchestrator: OrchestrationTargetSchema.optional(),
  executor: OrchestrationTargetSchema.optional(),
  presets: z.array(OrchestrationPresetSchema).optional(),
});

export type OrchestrationTarget = z.infer<typeof OrchestrationTargetSchema>;
export type OrchestrationPresetMember = z.infer<typeof OrchestrationPresetMemberSchema>;
export type OrchestrationPreset = z.infer<typeof OrchestrationPresetSchema>;
export type OrchestrationConfig = z.infer<typeof OrchestrationConfigSchema>;

/**
 * Orchestration needs agents to have the Paseo orchestration tools (create_agent), so it follows
 * Settings → Agent tools: the master switch and its Orchestration group. Mirrors the daemon's
 * `resolveDaemonToolsFromMutableConfig`.
 */
export function isOrchestrationEnabled(config: {
  tools?: { enabled?: boolean; groups?: { orchestration?: boolean } } | null;
  mcp?: { enabled?: boolean; injectIntoAgents?: boolean } | null;
  orchestration?: { enabled?: boolean } | null;
}): boolean {
  if (config.orchestration?.enabled === false) return false;
  const toolsEnabled =
    config.tools?.enabled ??
    (config.mcp?.enabled !== false && config.mcp?.injectIntoAgents !== false);
  return toolsEnabled && config.tools?.groups?.orchestration !== false;
}
