import { getOrchestrationRole, getParentAgentIdFromLabels } from "@getpaseo/protocol/agent-labels";
import type { Logger } from "pino";
import type { AgentManager } from "../agent-manager.js";
import type { AgentMessageDelivery } from "../agent-messages/delivery.js";
import { classifyFailoverError } from "../failover/error-classifier.js";

/** How long a model that hit its usage limit counts as out of quota for delegation. */
const EXHAUSTED_FOR_MS = 30 * 60 * 1000;

/**
 * Models that recently hit a usage limit while executing a step. Usage reports can lag or be
 * missing; the limit an executor just ran into is the freshest signal there is.
 */
const exhaustedUntil = new Map<string, number>();

function modelKey(provider: string, model: string | null | undefined): string {
  return `${provider}/${model ?? ""}`;
}

export function markModelExhausted(input: {
  provider: string;
  model: string | null | undefined;
  now?: number;
}): void {
  exhaustedUntil.set(
    modelKey(input.provider, input.model),
    (input.now ?? Date.now()) + EXHAUSTED_FOR_MS,
  );
}

export function isModelRecentlyExhausted(input: {
  provider: string;
  model: string | null | undefined;
  now?: number;
}): boolean {
  const key = modelKey(input.provider, input.model);
  const until = exhaustedUntil.get(key);
  if (until === undefined) return false;
  if (until > (input.now ?? Date.now())) return true;
  exhaustedUntil.delete(key);
  return false;
}

/** Test-only: forget every recorded limit. */
export function resetExhaustedModels(): void {
  exhaustedUntil.clear();
}

/** Usage-limit failures hand the step back; other failures are reported as usual. */
export function isUsageLimitFailure(input: {
  error: string;
  code?: string;
  diagnostic?: string;
}): boolean {
  const reason = classifyFailoverError(input.error, input.code, input.diagnostic);
  return reason === "quota_exhausted" || reason === "rate_limited";
}

export function formatUsageLimitNotice(input: {
  executorTitle: string;
  provider: string;
  model: string | null | undefined;
}): string {
  return [
    `Executor "${input.executorTitle}" on ${modelKey(input.provider, input.model)} hit its usage limit and was stopped before finishing. Its step is back with you.`,
    "Delegate that step again with create_agent to a team member that still has quota.",
    "If every team member is out of quota, the daemon will say so; then do the step yourself.",
  ].join("\n");
}

export interface ExecutorQuotaWatcherDeps {
  agentManager: Pick<AgentManager, "subscribe" | "getAgent" | "archiveAgentForClient">;
  agentMessages: () => AgentMessageDelivery;
  logger: Logger;
}

/**
 * When an executor hits a usage limit mid-step, there is no automatic handover to another model:
 * the executor is removed and its orchestrator decides who takes the step next.
 */
export function startExecutorQuotaWatcher(deps: ExecutorQuotaWatcherDeps): () => void {
  return deps.agentManager.subscribe((event) => {
    if (event.type !== "agent_stream" || event.event.type !== "turn_failed") return;
    const failure = event.event;
    if (!isUsageLimitFailure(failure)) return;
    const executor = deps.agentManager.getAgent(event.agentId);
    if (!executor || getOrchestrationRole(executor.labels) !== "executor") return;
    const orchestratorId = getParentAgentIdFromLabels(executor.labels);
    if (!orchestratorId) return;
    void handOffToOrchestrator({ deps, executor, orchestratorId });
  });
}

async function handOffToOrchestrator(input: {
  deps: ExecutorQuotaWatcherDeps;
  executor: NonNullable<ReturnType<AgentManager["getAgent"]>>;
  orchestratorId: string;
}): Promise<void> {
  const { deps, executor, orchestratorId } = input;
  const model = executor.runtimeInfo?.model ?? executor.config.model;
  markModelExhausted({ provider: executor.provider, model });
  const title = executor.config.title?.trim() || executor.id;
  try {
    await deps.agentMessages().enqueue({
      recipientId: orchestratorId,
      messageId: `orchestration-usage-limit:${executor.id}`,
      text: formatUsageLimitNotice({ executorTitle: title, provider: executor.provider, model }),
      source: {
        kind: "agent-notification",
        agentId: executor.id,
        title,
        event: "errored",
      },
      activeTurnBehavior: "steer",
      unarchive: false,
    });
    await deps.agentManager.archiveAgentForClient(executor.id);
    deps.logger.info(
      { executorId: executor.id, orchestratorId, provider: executor.provider, model },
      "Executor hit its usage limit; handed its step back to the orchestrator",
    );
  } catch (error) {
    deps.logger.warn(
      { err: error, executorId: executor.id, orchestratorId },
      "Failed to hand an out-of-quota executor's step back to its orchestrator",
    );
  }
}
