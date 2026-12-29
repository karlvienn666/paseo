import { getOrchestrationRole } from "@getpaseo/protocol/agent-labels";
import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { AgentProfile } from "@getpaseo/protocol/agent-profile";
import type {
  FailoverCandidate,
  FailoverConfig,
  FailoverReason,
  FailoverTrigger,
} from "@getpaseo/protocol/failover-config";
import type { AgentProvider } from "../agent-sdk-types.js";
import type { AgentManager, ManagedAgent } from "../agent-manager.js";
import type { AgentStorage } from "../agent-storage.js";
import { switchProviderAndSend } from "../provider-switch-turn.js";
import type { ProviderSwitchTakeoverContext } from "../provider-switch/index.js";
import type { DaemonConfigStore } from "../../daemon-config-store.js";
import type { TargetUsageReport } from "../../plugins/usage-sources/index.js";
import { classifyFailoverError, formatFailoverReasonLabel } from "./error-classifier.js";
import {
  resolveFailoverCandidates,
  targetUsageLookupKey,
  type AvailableProviderInfo,
} from "./candidate-ranker.js";
import { collectTakeoverWorkspaceSnapshot } from "./workspace-snapshot.js";

export const DEFAULT_TAKEOVER_RESUME_PROMPT =
  "Continue the task seamlessly from where the previous AI stopped. Review the attached takeover context and live workspace state, inspect any partial changes in the repository, and complete the interrupted request.";

const DEFAULT_MAX_CONSECUTIVE_AUTO_FAILOVERS = 2;
const AUTO_FAILOVER_STREAK_RESET_MS = 10 * 60 * 1_000;

interface AutoFailoverStreak {
  count: number;
  triedProviders: Set<string>;
  lastAt: number;
}

export interface FailoverUsageResolver {
  resolveTargetUsageReports(
    targets: readonly { provider: string; model?: string }[],
    options?: { forceRefresh?: boolean },
  ): Promise<readonly (readonly TargetUsageReport[])[]>;
}

export interface FailoverProviderCatalog {
  listAvailableProviders(cwd?: string): AvailableProviderInfo[];
}

export interface ProviderFailoverServiceDependencies {
  agentManager: AgentManager;
  agentStorage?: AgentStorage;
  daemonConfigStore: DaemonConfigStore;
  providerCatalog: FailoverProviderCatalog;
  usageResolver?: FailoverUsageResolver;
  logger: Logger;
  collectWorkspaceSnapshot?: typeof collectTakeoverWorkspaceSnapshot;
}

export interface ListFailoverCandidatesResult {
  agentId: string;
  recommendedCandidateId: string | null;
  candidates: FailoverCandidate[];
  detectedReason: FailoverReason | null;
  lastError: string | null;
  interruptedPrompt: string | null;
}

export interface ExecuteTakeoverOptions {
  candidateId?: string;
  provider?: AgentProvider;
  model?: string | null;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  providerOptions?: Record<string, unknown>;
  resumePrompt?: string;
  reason?: FailoverReason;
  trigger?: FailoverTrigger;
  includeWorkspaceSnapshot?: boolean;
  excludeProviders?: ReadonlySet<string>;
}

export interface ExecuteTakeoverResult {
  agent: ManagedAgent;
  switchedTo: {
    provider: AgentProvider;
    model?: string | null;
    label?: string;
  };
}

function readDetailPath(detail: Record<string, unknown>): string | null {
  if (typeof detail.filePath === "string") return detail.filePath;
  if (typeof detail.path === "string") return detail.path;
  return null;
}

function extractTouchedFilesFromRows(
  rows: readonly { item: { type: string; detail?: unknown } }[],
): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  for (let i = rows.length - 1; i >= 0 && files.length < 20; i--) {
    const item = rows[i]?.item;
    if (!item || item.type !== "tool_call" || !item.detail || typeof item.detail !== "object") {
      continue;
    }
    const candidatePath = readDetailPath(item.detail as Record<string, unknown>);
    if (candidatePath && !seen.has(candidatePath)) {
      seen.add(candidatePath);
      files.push(candidatePath);
    }
  }
  return files;
}

function collectUsageTargets(
  config: FailoverConfig,
  agentProfiles: readonly AgentProfile[],
  providers: readonly AvailableProviderInfo[],
): Array<{ provider: string; model?: string }> {
  const targetList: Array<{ provider: string; model?: string }> = [];
  const seenTargets = new Set<string>();
  const addTarget = (provider: string, model?: string) => {
    const key = targetUsageLookupKey(provider, model);
    if (seenTargets.has(key)) return;
    seenTargets.add(key);
    targetList.push(model ? { provider, model } : { provider });
  };

  for (const item of config.chain ?? []) {
    addTarget(item.provider, item.model);
  }
  for (const profile of agentProfiles) {
    addTarget(profile.provider, profile.model);
  }
  for (const providerInfo of providers) {
    if (providerInfo.available) {
      addTarget(providerInfo.provider, providerInfo.defaultModel);
    }
  }
  return targetList;
}

function chooseTakeoverCandidate(
  candidateState: ListFailoverCandidatesResult,
  options: ExecuteTakeoverOptions,
): FailoverCandidate | undefined {
  if (options.candidateId) {
    const found = candidateState.candidates.find((c) => c.id === options.candidateId);
    if (!found) {
      throw new Error(`Failover candidate '${options.candidateId}' not found`);
    }
    return found;
  }
  if (options.provider) {
    return candidateState.candidates.find(
      (c) => c.provider === options.provider && (!options.model || c.model === options.model),
    );
  }
  if (candidateState.recommendedCandidateId) {
    return candidateState.candidates.find((c) => c.id === candidateState.recommendedCandidateId);
  }
  return undefined;
}

function resolveTakeoverSwitchConfig(
  chosenCandidate: FailoverCandidate | undefined,
  options: ExecuteTakeoverOptions,
): {
  provider: AgentProvider;
  label: string;
  providerSwitch: {
    provider: AgentProvider;
    model?: string | null;
    modeId?: string | null;
    thinkingOptionId?: string | null;
    providerOptions?: Record<string, unknown>;
  };
} {
  const provider = options.provider ?? chosenCandidate?.provider;
  if (!provider) {
    throw new Error("No eligible replacement AI provider is available with remaining quota.");
  }
  const model = options.model !== undefined ? options.model : chosenCandidate?.model;
  const modeId = options.modeId !== undefined ? options.modeId : chosenCandidate?.modeId;
  const thinkingOptionId =
    options.thinkingOptionId !== undefined
      ? options.thinkingOptionId
      : chosenCandidate?.thinkingOptionId;
  const providerOptions = options.providerOptions ?? chosenCandidate?.options;

  return {
    provider,
    label: chosenCandidate?.label ?? provider,
    providerSwitch: {
      provider,
      ...(model !== undefined ? { model } : {}),
      ...(modeId !== undefined ? { modeId } : {}),
      ...(thinkingOptionId !== undefined ? { thinkingOptionId } : {}),
      ...(providerOptions !== undefined ? { providerOptions } : {}),
    },
  };
}

function buildTakeoverContinuationPrompt(
  optionsResumePrompt: string | undefined,
  configResumePrompt: string | undefined,
  interruptedPrompt: string | null,
): string {
  const baseResumePrompt =
    optionsResumePrompt?.trim() || configResumePrompt?.trim() || DEFAULT_TAKEOVER_RESUME_PROMPT;
  if (interruptedPrompt && !baseResumePrompt.includes(interruptedPrompt)) {
    return `${baseResumePrompt}\n\nInterrupted user request to complete:\n${interruptedPrompt}`;
  }
  return baseResumePrompt;
}

// An executor's step goes back to its orchestrator instead (orchestration/executor-quota.ts).
function isAutoFailoverCandidate(
  agent: { internal?: boolean; labels?: Record<string, string> } | null | undefined,
  stored: { archivedAt?: string | null } | null | undefined,
): boolean {
  if (!agent || agent.internal || stored?.archivedAt) return false;
  return getOrchestrationRole(agent.labels) !== "executor";
}

export class ProviderFailoverService {
  private readonly logger: Logger;
  private readonly streaks = new Map<string, AutoFailoverStreak>();
  private readonly inFlightAutoFailovers = new Set<string>();
  private unsubscribeAgentEvents: (() => void) | null = null;
  private readonly snapshotCollector: typeof collectTakeoverWorkspaceSnapshot;

  constructor(private readonly deps: ProviderFailoverServiceDependencies) {
    this.logger = deps.logger.child({ module: "provider-failover" });
    this.snapshotCollector = deps.collectWorkspaceSnapshot ?? collectTakeoverWorkspaceSnapshot;
  }

  public start(): void {
    if (this.unsubscribeAgentEvents) return;
    this.unsubscribeAgentEvents = this.deps.agentManager.subscribe((event) => {
      if (event.type !== "agent_stream") return;
      const stream = event.event;
      if (stream.type === "turn_completed") {
        this.streaks.delete(event.agentId);
        return;
      }
      if (stream.type === "turn_failed") {
        void this.maybeAutoFailover(
          event.agentId,
          stream.provider,
          stream.error,
          stream.code,
          stream.diagnostic,
        );
      }
    });
  }

  public stop(): void {
    this.unsubscribeAgentEvents?.();
    this.unsubscribeAgentEvents = null;
    this.streaks.clear();
    this.inFlightAutoFailovers.clear();
  }

  public getFailoverConfig(): FailoverConfig {
    return this.deps.daemonConfigStore.get().failover ?? {};
  }

  public async listCandidates(
    agentId: string,
    options?: { forceRefreshUsage?: boolean; excludeProviders?: ReadonlySet<string> },
  ): Promise<ListFailoverCandidatesResult> {
    const context = await this.readAgentIdentity(agentId);
    const config = this.getFailoverConfig();
    const agentProfiles = this.deps.daemonConfigStore.get().agentProfiles ?? [];
    const providers = this.deps.providerCatalog.listAvailableProviders(context.cwd);
    const targetList = collectUsageTargets(config, agentProfiles, providers);
    const usageReportsByTarget = await this.fetchUsageMap(
      agentId,
      targetList,
      options?.forceRefreshUsage,
    );

    const { candidates, recommendedCandidateId } = resolveFailoverCandidates({
      currentProvider: context.currentProvider,
      currentModel: context.currentModel,
      config,
      agentProfiles,
      providers,
      usageReportsByTarget,
      excludeProviders: options?.excludeProviders,
    });

    const detectedReason = classifyFailoverError(context.lastError);
    const interruptedPrompt = await this.readLastPromptText(agentId);

    return {
      agentId,
      recommendedCandidateId,
      candidates,
      detectedReason,
      lastError: context.lastError,
      interruptedPrompt,
    };
  }

  public async executeTakeover(
    agentId: string,
    options: ExecuteTakeoverOptions = {},
  ): Promise<ExecuteTakeoverResult> {
    const candidateState = await this.listCandidates(agentId, {
      excludeProviders: options.excludeProviders,
    });
    const identity = await this.readAgentIdentity(agentId);
    const chosenCandidate = chooseTakeoverCandidate(candidateState, options);
    const resolved = resolveTakeoverSwitchConfig(chosenCandidate, options);
    const trigger: FailoverTrigger = options.trigger ?? "assisted";
    const reason: FailoverReason = options.reason ?? candidateState.detectedReason ?? "manual";

    const takeoverContext = await this.buildTakeoverContext({
      agentId,
      cwd: identity.cwd ?? "",
      trigger,
      reason,
      candidateState,
      includeWorkspaceSnapshot: options.includeWorkspaceSnapshot !== false,
    });

    const finalPrompt = buildTakeoverContinuationPrompt(
      options.resumePrompt,
      this.getFailoverConfig().resumePrompt,
      candidateState.interruptedPrompt,
    );

    if (!this.deps.agentStorage) {
      throw new Error("Agent storage is required for provider failover takeover");
    }

    const result = await switchProviderAndSend({
      agentManager: this.deps.agentManager,
      agentStorage: this.deps.agentStorage,
      logger: this.logger,
      agentId,
      providerSwitch: resolved.providerSwitch,
      prompt: finalPrompt,
      messageId: `takeover-${randomUUID()}`,
      idleOnly: false,
      clearPendingPermissions: true,
      takeoverContext,
      trigger,
      reason,
    });

    if (result.disposition === "turn_started") {
      await result.started;
    }

    const agent = this.deps.agentManager.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent '${agentId}' unavailable after failover switch`);
    }

    return {
      agent,
      switchedTo: {
        provider: resolved.provider,
        model: resolved.providerSwitch.model ?? agent.config.model ?? null,
        label: resolved.label,
      },
    };
  }

  private async readAgentIdentity(agentId: string): Promise<{
    currentProvider: string;
    currentModel: string | null;
    cwd: string | undefined;
    lastError: string | null;
  }> {
    const agent = this.deps.agentManager.getAgent(agentId);
    const stored = agent ? null : await this.deps.agentStorage?.get(agentId);
    const currentProvider = agent?.provider ?? stored?.provider;
    if (!currentProvider) {
      throw new Error(`Agent '${agentId}' not found`);
    }
    return {
      currentProvider,
      currentModel: agent?.config.model ?? stored?.config?.model ?? null,
      cwd: agent?.cwd ?? stored?.cwd,
      lastError: agent?.lastError ?? stored?.lastError ?? null,
    };
  }

  private async fetchUsageMap(
    agentId: string,
    targetList: readonly { provider: string; model?: string }[],
    forceRefresh?: boolean,
  ): Promise<Map<string, readonly TargetUsageReport[]>> {
    const usageReportsByTarget = new Map<string, readonly TargetUsageReport[]>();
    if (!this.deps.usageResolver || targetList.length === 0) {
      return usageReportsByTarget;
    }
    try {
      const resolved = await this.deps.usageResolver.resolveTargetUsageReports(targetList, {
        forceRefresh,
      });
      for (let i = 0; i < targetList.length; i++) {
        const target = targetList[i]!;
        const reports = resolved[i] ?? [];
        usageReportsByTarget.set(targetUsageLookupKey(target.provider, target.model), reports);
        if (!usageReportsByTarget.has(targetUsageLookupKey(target.provider, null))) {
          usageReportsByTarget.set(targetUsageLookupKey(target.provider, null), reports);
        }
      }
    } catch (error) {
      this.logger.warn(
        { err: error, agentId },
        "Failed to resolve usage reports for failover candidates",
      );
    }
    return usageReportsByTarget;
  }

  private async buildTakeoverContext(input: {
    agentId: string;
    cwd: string;
    trigger: FailoverTrigger;
    reason: FailoverReason;
    candidateState: ListFailoverCandidatesResult;
    includeWorkspaceSnapshot: boolean;
  }): Promise<ProviderSwitchTakeoverContext> {
    const [pinnedGoal, workspaceSnapshot, recentTail] = await Promise.all([
      this.readFirstPromptText(input.agentId),
      input.includeWorkspaceSnapshot ? this.snapshotCollector(input.cwd) : Promise.resolve(null),
      this.deps.agentManager
        .fetchTimeline(input.agentId, { direction: "tail", limit: 40, wholeTurns: false })
        .catch(() => null),
    ]);

    return {
      pinnedGoal,
      trigger: input.trigger,
      failureReason: formatFailoverReasonLabel(input.reason),
      failureMessage: input.candidateState.lastError,
      interruptedPrompt: input.candidateState.interruptedPrompt,
      workspaceSnapshot,
      recentlyTouchedFiles: recentTail ? extractTouchedFilesFromRows(recentTail.rows) : [],
    };
  }

  private async maybeAutoFailover(
    agentId: string,
    failedProvider: AgentProvider,
    error: string,
    code?: string,
    diagnostic?: string,
  ): Promise<void> {
    const config = this.getFailoverConfig();
    if (config.autoFailover !== true || config.enabled === false) return;

    const reason = classifyFailoverError(error, code, diagnostic);
    if (!reason || this.inFlightAutoFailovers.has(agentId)) return;

    const agent = this.deps.agentManager.getAgent(agentId);
    const stored = await this.deps.agentStorage?.get(agentId);
    if (!isAutoFailoverCandidate(agent, stored)) return;

    const now = Date.now();
    const maxConsecutive =
      config.maxConsecutiveAutoFailovers ?? DEFAULT_MAX_CONSECUTIVE_AUTO_FAILOVERS;
    let streak = this.streaks.get(agentId);
    if (!streak || now - streak.lastAt > AUTO_FAILOVER_STREAK_RESET_MS) {
      streak = { count: 0, triedProviders: new Set<string>(), lastAt: now };
      this.streaks.set(agentId, streak);
    }

    streak.triedProviders.add(failedProvider);
    if (streak.count >= maxConsecutive) {
      this.logger.warn(
        { agentId, failedProvider, count: streak.count, maxConsecutive, reason },
        "Skipping automatic failover: max consecutive auto-failovers reached",
      );
      return;
    }

    this.inFlightAutoFailovers.add(agentId);
    try {
      await new Promise((resolve) => setTimeout(resolve, 150));

      const current = this.deps.agentManager.getAgent(agentId);
      const currentStored = await this.deps.agentStorage?.get(agentId);
      if (!current || currentStored?.archivedAt || current.lifecycle === "running") {
        return;
      }

      streak.count += 1;
      streak.lastAt = Date.now();

      this.logger.info(
        { agentId, failedProvider, reason, attempt: streak.count },
        "Triggering automatic provider failover",
      );

      const outcome = await this.executeTakeover(agentId, {
        trigger: "auto",
        reason,
        excludeProviders: streak.triedProviders,
      });

      this.logger.info(
        {
          agentId,
          fromProvider: failedProvider,
          toProvider: outcome.switchedTo.provider,
          toModel: outcome.switchedTo.model,
          reason,
        },
        "Automatic provider failover succeeded",
      );
    } catch (failoverError) {
      this.logger.warn(
        { err: failoverError, agentId, failedProvider, reason },
        "Automatic provider failover could not complete; falling back to assisted takeover banner",
      );
    } finally {
      this.inFlightAutoFailovers.delete(agentId);
    }
  }

  private async readFirstPromptText(agentId: string): Promise<string | null> {
    try {
      const prompts = await this.deps.agentManager.getTimelinePrompts(agentId);
      const first = prompts.rows.find(
        (row) =>
          !row.rejected && row.item.type === "user_message" && row.item.text.trim().length > 0,
      );
      return first && first.item.type === "user_message" ? first.item.text.trim() : null;
    } catch {
      return null;
    }
  }

  private async readLastPromptText(agentId: string): Promise<string | null> {
    try {
      const prompts = await this.deps.agentManager.getTimelinePrompts(agentId);
      for (let i = prompts.rows.length - 1; i >= 0; i--) {
        const row = prompts.rows[i];
        if (row && row.item.type === "user_message" && row.item.text.trim().length > 0) {
          return row.item.text.trim();
        }
      }
      return null;
    } catch {
      return null;
    }
  }
}
