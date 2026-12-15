import { describe, expect, it } from "vitest";
import type { TargetUsageReport } from "../../plugins/usage-sources/index.js";
import {
  resolveFailoverCandidates,
  summarizeCandidateUsage,
  targetUsageLookupKey,
} from "./candidate-ranker.js";

function makeAvailableUsageReport(
  sourceId: string,
  remainingPct: number,
  resetsAt?: string,
): TargetUsageReport {
  return {
    status: "ready",
    stale: false,
    entry: {
      id: `${sourceId}:default`,
      account: {},
      fetchedAt: "2026-12-13T00:00:00.000Z",
      sourceId,
      sourceLabel: sourceId,
      report: {
        status: "available",
        windows: [
          {
            id: "primary",
            label: "5h",
            remainingPct,
            usedPct: 100 - remainingPct,
            ...(resetsAt ? { resetsAt } : {}),
          },
        ],
      },
    },
  };
}

function makeNoQuotaReport(sourceId: string): TargetUsageReport {
  return {
    status: "ready",
    stale: false,
    entry: {
      id: `${sourceId}:default`,
      account: {},
      fetchedAt: "2026-12-13T00:00:00.000Z",
      sourceId,
      sourceLabel: sourceId,
      report: {
        status: "unavailable",
        problem: { kind: "no_quota" },
      },
    },
  };
}

describe("candidate-ranker", () => {
  it("picks the tightest remaining quota window", () => {
    const summary = summarizeCandidateUsage([
      makeAvailableUsageReport("claude", 72, "2026-12-13T05:00:00.000Z"),
      makeAvailableUsageReport("claude", 15, "2026-12-13T02:00:00.000Z"),
    ]);
    expect(summary.usageStatus).toBe("available");
    expect(summary.remainingPct).toBe(15);
    expect(summary.resetsAt).toBe("2026-12-13T02:00:00.000Z");
  });

  it("ranks configured chain in priority order and skips low-quota / exhausted providers", () => {
    const usage = new Map<string, readonly TargetUsageReport[]>([
      [targetUsageLookupKey("codex", "gpt-5"), [makeAvailableUsageReport("codex", 4)]],
      [targetUsageLookupKey("copilot", null), [makeAvailableUsageReport("copilot", 82)]],
      [targetUsageLookupKey("opencode", null), [makeNoQuotaReport("opencode")]],
    ]);

    const result = resolveFailoverCandidates({
      currentProvider: "claude",
      config: {
        minRemainingPct: 10,
        chain: [
          { id: "c1", label: "Codex Fast", provider: "codex", model: "gpt-5" },
          { id: "c2", label: "Copilot", provider: "copilot" },
          { id: "c3", label: "OpenCode", provider: "opencode" },
        ],
      },
      providers: [
        { provider: "claude", label: "Claude", available: true },
        { provider: "codex", label: "Codex", available: true },
        { provider: "copilot", label: "Copilot", available: true },
        { provider: "opencode", label: "OpenCode", available: true },
      ],
      usageReportsByTarget: usage,
    });

    expect(result.recommendedCandidateId).toBe("c2");
    const codex = result.candidates.find((c) => c.id === "c1");
    expect(codex?.eligible).toBe(false);
    expect(codex?.ineligibleReason).toContain("Low remaining quota");
    const opencode = result.candidates.find((c) => c.id === "c3");
    expect(opencode?.eligible).toBe(false);
    expect(opencode?.ineligibleReason).toBe("Quota exhausted");
  });

  it("ranks non-chain providers by highest remaining quota when no chain is configured", () => {
    const usage = new Map<string, readonly TargetUsageReport[]>([
      [targetUsageLookupKey("codex", null), [makeAvailableUsageReport("codex", 35)]],
      [targetUsageLookupKey("copilot", null), [makeAvailableUsageReport("copilot", 91)]],
    ]);

    const result = resolveFailoverCandidates({
      currentProvider: "claude",
      providers: [
        { provider: "claude", label: "Claude", available: true },
        { provider: "codex", label: "Codex", available: true },
        { provider: "copilot", label: "Copilot", available: true },
      ],
      usageReportsByTarget: usage,
    });

    expect(result.recommendedCandidateId).toBe("provider:copilot");
    expect(result.candidates[0]?.provider).toBe("copilot");
    expect(result.candidates[1]?.provider).toBe("codex");
  });
});
