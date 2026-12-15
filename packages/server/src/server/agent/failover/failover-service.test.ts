import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import type { AgentStreamEvent } from "../agent-sdk-types.js";
import type { AgentManager, AgentSubscriber, ManagedAgent } from "../agent-manager.js";
import type { DaemonConfigStore } from "../../daemon-config-store.js";
import { ProviderFailoverService } from "./failover-service.js";

function createFakeAgentManager(initialProvider = "claude") {
  const subscribers = new Set<AgentSubscriber>();
  let currentProvider = initialProvider;
  let lastError: string | null = null;
  const switchCalls: Array<{ agentId: string; input: Record<string, unknown> }> = [];

  const makeAgent = (): ManagedAgent =>
    ({
      id: "agent-1",
      provider: currentProvider,
      cwd: "/tmp/repo",
      lifecycle: lastError ? "error" : "idle",
      lastError,
      config: { provider: currentProvider, cwd: "/tmp/repo", model: "default-model" },
      internal: false,
      archivedAt: null,
    }) as unknown as ManagedAgent;

  const agentManager = {
    getAgent: vi.fn((id: string) => (id === "agent-1" ? makeAgent() : null)),
    subscribe: vi.fn((cb: AgentSubscriber) => {
      subscribers.add(cb);
      return () => subscribers.delete(cb);
    }),
    getTimelinePrompts: vi.fn(async () => ({
      head: { epoch: 1, headSeq: 2, activeSegmentStartSeq: 0 },
      rows: [
        {
          seqStart: 1,
          timestamp: new Date(),
          item: { type: "user_message", text: "Build feature X end to end" },
        },
        {
          seqStart: 2,
          timestamp: new Date(),
          item: { type: "user_message", text: "Now finish writing tests for feature X" },
        },
      ],
    })),
    fetchTimeline: vi.fn(async () => ({
      rows: [],
      hasOlder: false,
    })),
    switchAgentProvider: vi.fn(async (agentId: string, input: Record<string, unknown>) => {
      switchCalls.push({ agentId, input });
      currentProvider = String(input.toProvider);
      lastError = null;
      const switchedAgent = makeAgent();
      const switchedResult = {
        agent: switchedAgent,
        handoffPrompt: input.prompt,
        markerSeq: 3,
        context: { includedItems: 2, truncated: false, charCount: 200, budgetChars: 10000 },
      };
      const admit = input.admitFirstTurn as
        | ((result: unknown, token: string) => Promise<void>)
        | undefined;
      if (admit) {
        await admit(switchedResult, "res-token");
      }
      return switchedResult;
    }),
    streamAgent: vi.fn(async () => {
      return {
        waitForStart: Promise.resolve(),
      };
    }),
  } as unknown as AgentManager;

  // Mock startAgentRun path via streamAgent or switchAgentProvider
  return {
    agentManager,
    switchCalls,
    setLastError(err: string | null) {
      lastError = err;
    },
    emitStreamEvent(event: AgentStreamEvent) {
      for (const sub of subscribers) {
        sub({ type: "agent_stream", agentId: "agent-1", event });
      }
    },
  };
}

describe("ProviderFailoverService", () => {
  it("lists ranked candidates and detects quota reason from lastError", async () => {
    const fake = createFakeAgentManager("claude");
    fake.setLastError("You exceeded your current quota for Claude");

    const daemonConfigStore = {
      get: () => ({
        failover: { enabled: true, minRemainingPct: 10 },
        agentProfiles: [],
      }),
    } as unknown as DaemonConfigStore;

    const service = new ProviderFailoverService({
      agentManager: fake.agentManager,
      daemonConfigStore,
      providerCatalog: {
        listAvailableProviders: () => [
          { provider: "claude", label: "Claude", available: true },
          { provider: "codex", label: "Codex", available: true },
          { provider: "copilot", label: "Copilot", available: true },
        ],
      },
      usageResolver: {
        resolveTargetUsageReports: async (targets) =>
          targets.map((target) => [
            {
              status: "ready" as const,
              stale: false,
              entry: {
                id: `${target.provider}:default`,
                account: {},
                fetchedAt: "2026-12-13T00:00:00.000Z",
                sourceId: target.provider,
                sourceLabel: target.provider,
                report: {
                  status: "available" as const,
                  windows: [
                    {
                      id: "main",
                      label: "Main",
                      remainingPct: target.provider === "copilot" ? 88 : 40,
                      usedPct: target.provider === "copilot" ? 12 : 60,
                    },
                  ],
                },
              },
            },
          ]),
      },
      logger: pino({ level: "silent" }),
      collectWorkspaceSnapshot: async () => null,
    });

    const listed = await service.listCandidates("agent-1");
    expect(listed.detectedReason).toBe("quota_exhausted");
    expect(listed.interruptedPrompt).toBe("Now finish writing tests for feature X");
    expect(listed.recommendedCandidateId).toBe("provider:copilot");
    expect(listed.candidates.find((c) => c.provider === "claude")?.eligible).toBe(false);
  });

  it("ignores non-failover errors during automatic failover monitoring", async () => {
    const fake = createFakeAgentManager("claude");
    const daemonConfigStore = {
      get: () => ({
        failover: { enabled: true, autoFailover: true },
        agentProfiles: [],
      }),
    } as unknown as DaemonConfigStore;

    const service = new ProviderFailoverService({
      agentManager: fake.agentManager,
      daemonConfigStore,
      providerCatalog: {
        listAvailableProviders: () => [
          { provider: "claude", label: "Claude", available: true },
          { provider: "codex", label: "Codex", available: true },
        ],
      },
      logger: pino({ level: "silent" }),
      collectWorkspaceSnapshot: async () => null,
    });

    service.start();
    fake.setLastError("SyntaxError: unexpected token");
    fake.emitStreamEvent({
      type: "turn_failed",
      provider: "claude",
      error: "SyntaxError: unexpected token",
    });

    await new Promise((r) => setTimeout(r, 220));
    expect(fake.switchCalls).toHaveLength(0);
    service.stop();
  });
});
