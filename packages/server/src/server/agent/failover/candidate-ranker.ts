import type { AgentProfile } from "@getpaseo/protocol/agent-profile";
import type {
  FailoverCandidate,
  FailoverConfig,
  FailoverTarget,
} from "@getpaseo/protocol/failover-config";
import type { TargetUsageReport } from "../../plugins/usage-sources/index.js";

export interface AvailableProviderInfo {
  provider: string;
  label: string;
  available: boolean;
  defaultModel?: string;
}

export interface UsageSummaryForCandidate {
  remainingPct: number | null;
  usedPct: number | null;
  resetsAt: string | null;
  usageStatus: "available" | "unavailable" | "error" | "unknown";
  unavailableReason?: string;
}

export interface ResolveFailoverCandidatesInput {
  currentProvider: string;
  currentModel?: string | null;
  config?: FailoverConfig;
  agentProfiles?: readonly AgentProfile[];
  providers: readonly AvailableProviderInfo[];
  usageReportsByTarget: ReadonlyMap<string, readonly TargetUsageReport[]>;
  excludeProviders?: ReadonlySet<string>;
}

export interface ResolveFailoverCandidatesResult {
  candidates: FailoverCandidate[];
  recommendedCandidateId: string | null;
}

export const DEFAULT_MIN_REMAINING_PCT = 10;

export function targetUsageLookupKey(provider: string, model?: string | null): string {
  return `${provider}::${model ?? ""}`;
}

interface QuotaAccumulator {
  lowestRemaining: number | null;
  highestUsed: number | null;
  earliestReset: string | null;
}

function recordQuotaReading(
  acc: QuotaAccumulator,
  rem: number | null,
  used: number | null,
  resetsAt?: string | null,
): void {
  if (rem !== null && (acc.lowestRemaining === null || rem < acc.lowestRemaining)) {
    acc.lowestRemaining = Math.round(rem * 10) / 10;
  }
  if (used !== null && (acc.highestUsed === null || used > acc.highestUsed)) {
    acc.highestUsed = Math.round(used * 10) / 10;
  }
  if (resetsAt && (!acc.earliestReset || resetsAt < acc.earliestReset)) {
    acc.earliestReset = resetsAt;
  }
}

function resolveWindowPct(window: { remainingPct?: number | null; usedPct?: number | null }): {
  rem: number | null;
  used: number | null;
} {
  let rem: number | null = null;
  if (typeof window.remainingPct === "number") {
    rem = window.remainingPct;
  } else if (typeof window.usedPct === "number") {
    rem = Math.max(0, 100 - window.usedPct);
  }

  let used: number | null = null;
  if (typeof window.usedPct === "number") {
    used = window.usedPct;
  } else if (rem !== null) {
    used = Math.max(0, 100 - rem);
  }
  return { rem, used };
}

function absorbAvailableReport(
  acc: QuotaAccumulator,
  available: {
    windows?: readonly {
      remainingPct?: number | null;
      usedPct?: number | null;
      resetsAt?: string | null;
    }[];
    balances?: readonly { remaining?: number | null; limit?: number | null }[];
  },
): void {
  for (const window of available.windows ?? []) {
    const { rem, used } = resolveWindowPct(window);
    recordQuotaReading(acc, rem, used, window.resetsAt);
  }
  for (const balance of available.balances ?? []) {
    if (
      typeof balance.remaining === "number" &&
      typeof balance.limit === "number" &&
      balance.limit > 0
    ) {
      const remPct = Math.max(0, Math.min(100, (balance.remaining / balance.limit) * 100));
      recordQuotaReading(acc, remPct, Math.max(0, 100 - remPct));
    }
  }
}

function formatUnavailableProblem(kind: string): string {
  if (kind === "no_quota") return "Quota exhausted";
  if (kind === "expired") return "Credentials expired";
  return "Provider rejected credentials";
}

/**
 * Distills one or more usage reports for a candidate into a single quota summary.
 * Uses the tightest (lowest remaining %) window so we don't pick an AI whose 5-hour
 * or weekly window is already exhausted.
 */
export function summarizeCandidateUsage(
  reports: readonly TargetUsageReport[] | undefined,
): UsageSummaryForCandidate {
  if (!reports || reports.length === 0) {
    return {
      remainingPct: null,
      usedPct: null,
      resetsAt: null,
      usageStatus: "unknown",
    };
  }

  const acc: QuotaAccumulator = {
    lowestRemaining: null,
    highestUsed: null,
    earliestReset: null,
  };
  let sawAvailable = false;
  let sawUnavailableReason: string | undefined;
  let sawError = false;

  for (const report of reports) {
    if (report.status === "pending") continue;
    const outcome = report.entry.report;
    if (outcome.status === "unavailable") {
      sawUnavailableReason = formatUnavailableProblem(outcome.problem.kind);
      continue;
    }
    if (outcome.status === "error") {
      sawError = true;
    }
    const available =
      outcome.status === "available" ? outcome : report.entry.lastSuccessful?.report;
    if (!available) continue;
    sawAvailable = true;
    absorbAvailableReport(acc, available);
  }

  if (sawUnavailableReason && !sawAvailable) {
    return {
      remainingPct: 0,
      usedPct: 100,
      resetsAt: null,
      usageStatus: "unavailable",
      unavailableReason: sawUnavailableReason,
    };
  }
  if (sawAvailable) {
    return {
      remainingPct: acc.lowestRemaining,
      usedPct: acc.highestUsed,
      resetsAt: acc.earliestReset,
      usageStatus: "available",
    };
  }
  return {
    remainingPct: null,
    usedPct: null,
    resetsAt: null,
    usageStatus: sawError ? "error" : "unknown",
  };
}

interface RawCandidateSpec {
  id: string;
  label: string;
  profileId?: string;
  provider: string;
  model?: string;
  modeId?: string;
  thinkingOptionId?: string;
  options?: Record<string, unknown>;
  source: "chain" | "profile" | "provider";
  order: number;
}

function formatChainLabel(
  explicitLabel: string | undefined,
  profileName: string | undefined,
  providerLabel: string,
  model: string | undefined,
): string {
  const trimmed = explicitLabel?.trim();
  if (trimmed) return trimmed;
  if (profileName) return profileName;
  return model ? `${providerLabel} (${model})` : providerLabel;
}

function buildChainSpec(
  target: FailoverTarget,
  profileMap: ReadonlyMap<string, AgentProfile>,
  providerMap: ReadonlyMap<string, AvailableProviderInfo>,
): Omit<RawCandidateSpec, "order"> {
  const linkedProfile = target.profileId ? profileMap.get(target.profileId) : undefined;
  const provider = linkedProfile?.provider ?? target.provider;
  const model = target.model ?? linkedProfile?.model;
  const providerLabel = providerMap.get(provider)?.label ?? provider;
  const label = formatChainLabel(target.label, linkedProfile?.name, providerLabel, model);

  return {
    id: target.id,
    label,
    profileId: target.profileId ?? linkedProfile?.id,
    provider,
    model,
    modeId: target.modeId ?? linkedProfile?.modeId,
    thinkingOptionId: target.thinkingOptionId ?? linkedProfile?.thinkingOptionId,
    options: target.options ?? linkedProfile?.options,
    source: "chain",
  };
}

function buildRawCandidates(
  config: FailoverConfig | undefined,
  agentProfiles: readonly AgentProfile[] | undefined,
  providers: readonly AvailableProviderInfo[],
): RawCandidateSpec[] {
  const providerMap = new Map(providers.map((entry) => [entry.provider, entry]));
  const profileMap = new Map((agentProfiles ?? []).map((profile) => [profile.id, profile]));
  const result: RawCandidateSpec[] = [];
  const seenKeys = new Set<string>();
  let order = 0;

  const pushUnique = (spec: Omit<RawCandidateSpec, "order">) => {
    const dedupeKey = spec.profileId
      ? `profile:${spec.profileId}`
      : `provider:${spec.provider}:${spec.model ?? ""}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    result.push({ ...spec, order: order++ });
  };

  for (const target of (config?.chain ?? []) as readonly FailoverTarget[]) {
    pushUnique(buildChainSpec(target, profileMap, providerMap));
  }

  for (const profile of agentProfiles ?? []) {
    pushUnique({
      id: `profile:${profile.id}`,
      label: profile.name,
      profileId: profile.id,
      provider: profile.provider,
      model: profile.model,
      modeId: profile.modeId,
      thinkingOptionId: profile.thinkingOptionId,
      options: profile.options,
      source: "profile",
    });
  }

  for (const providerInfo of providers) {
    pushUnique({
      id: `provider:${providerInfo.provider}`,
      label: providerInfo.label,
      provider: providerInfo.provider,
      model: providerInfo.defaultModel,
      source: "provider",
    });
  }

  return result;
}

/**
 * Builds and ranks all failover/takeover candidates for an agent, combining
 * configured fallback chain priority, agent profiles, available providers,
 * and live quota usage reports.
 */
export function resolveFailoverCandidates(
  input: ResolveFailoverCandidatesInput,
): ResolveFailoverCandidatesResult {
  const minRemainingPct = input.config?.minRemainingPct ?? DEFAULT_MIN_REMAINING_PCT;
  const providerMap = new Map(input.providers.map((entry) => [entry.provider, entry]));
  const rawSpecs = buildRawCandidates(input.config, input.agentProfiles, input.providers);

  const enriched = rawSpecs.map((spec) => {
    const providerInfo = providerMap.get(spec.provider);
    const available = providerInfo?.available === true;
    const usageReports =
      input.usageReportsByTarget.get(targetUsageLookupKey(spec.provider, spec.model)) ??
      input.usageReportsByTarget.get(targetUsageLookupKey(spec.provider, null));
    const usage = summarizeCandidateUsage(usageReports);

    let eligible = true;
    let ineligibleReason: string | undefined;

    if (spec.provider === input.currentProvider) {
      eligible = false;
      ineligibleReason = "Current active provider";
    } else if (!available) {
      eligible = false;
      ineligibleReason = "Provider not available";
    } else if (input.excludeProviders?.has(spec.provider)) {
      eligible = false;
      ineligibleReason = "Already tried in this failover streak";
    } else if (usage.usageStatus === "unavailable") {
      eligible = false;
      ineligibleReason = usage.unavailableReason ?? "Quota unavailable";
    } else if (usage.remainingPct !== null && usage.remainingPct < minRemainingPct) {
      eligible = false;
      ineligibleReason = `Low remaining quota (${usage.remainingPct}% < ${minRemainingPct}%)`;
    }

    const candidate: FailoverCandidate = {
      id: spec.id,
      label: spec.label,
      ...(spec.profileId ? { profileId: spec.profileId } : {}),
      provider: spec.provider,
      ...(spec.model ? { model: spec.model } : {}),
      ...(spec.modeId ? { modeId: spec.modeId } : {}),
      ...(spec.thinkingOptionId ? { thinkingOptionId: spec.thinkingOptionId } : {}),
      ...(spec.options ? { options: spec.options } : {}),
      available,
      remainingPct: usage.remainingPct,
      usedPct: usage.usedPct,
      resetsAt: usage.resetsAt,
      usageStatus: usage.usageStatus,
      eligible,
      ...(ineligibleReason ? { ineligibleReason } : {}),
      source: spec.source,
    };

    return { candidate, order: spec.order };
  });

  const sourcePriority = (source: FailoverCandidate["source"]): number => {
    if (source === "chain") return 0;
    if (source === "profile") return 1;
    return 2;
  };

  enriched.sort((a, b) => {
    if (a.candidate.eligible !== b.candidate.eligible) {
      return a.candidate.eligible ? -1 : 1;
    }
    const sourceDiff = sourcePriority(a.candidate.source) - sourcePriority(b.candidate.source);
    if (sourceDiff !== 0) return sourceDiff;

    if (a.candidate.source === "chain" && b.candidate.source === "chain") {
      return a.order - b.order;
    }

    const remA = a.candidate.remainingPct ?? -1;
    const remB = b.candidate.remainingPct ?? -1;
    if (remA !== remB) return remB - remA;

    return a.order - b.order;
  });

  const candidates = enriched.map((entry) => entry.candidate);
  const recommendedCandidateId = candidates.find((entry) => entry.eligible)?.id ?? null;

  return { candidates, recommendedCandidateId };
}
