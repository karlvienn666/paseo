import { afterEach, describe, expect, test, vi } from "vitest";
import {
  executorLabels,
  ORCHESTRATION_ROLE_LABEL,
  PARENT_AGENT_ID_LABEL,
} from "@getpaseo/protocol/agent-labels";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import {
  formatUsageLimitNotice,
  isModelRecentlyExhausted,
  isUsageLimitFailure,
  markModelExhausted,
  resetExhaustedModels,
  startExecutorQuotaWatcher,
} from "./executor-quota.js";

afterEach(() => resetExhaustedModels());

describe("usage limits", () => {
  test("recognizes quota and rate limits, not other failures", () => {
    expect(isUsageLimitFailure({ error: "You've hit your usage limit. Try again at 5pm." })).toBe(
      true,
    );
    expect(isUsageLimitFailure({ error: "429 Too Many Requests: rate limit exceeded" })).toBe(true);
    expect(isUsageLimitFailure({ error: "TypeError: cannot read properties of undefined" })).toBe(
      false,
    );
  });

  test("remembers an exhausted model for a while", () => {
    markModelExhausted({ provider: "codex", model: "sol", now: 0 });
    expect(isModelRecentlyExhausted({ provider: "codex", model: "sol", now: 1000 })).toBe(true);
    expect(isModelRecentlyExhausted({ provider: "codex", model: "other", now: 1000 })).toBe(false);
    expect(isModelRecentlyExhausted({ provider: "codex", model: "sol", now: 31 * 60 * 1000 })).toBe(
      false,
    );
  });
});

describe("startExecutorQuotaWatcher", () => {
  function setup(labels: Record<string, string>) {
    let listener: ((event: unknown) => void) | null = null;
    const enqueue = vi.fn(async () => ({}) as never);
    const archiveAgentForClient = vi.fn(async () => ({ archivedAt: "now" }));
    const executor = {
      id: "exec-1",
      provider: "codex",
      labels,
      config: { model: "sol", title: "Create beta.txt" },
      runtimeInfo: { model: "sol" },
    };
    startExecutorQuotaWatcher({
      agentManager: {
        subscribe: (callback: (event: unknown) => void) => {
          listener = callback;
          return () => {};
        },
        getAgent: () => executor,
        archiveAgentForClient,
      } as never,
      agentMessages: () => ({ enqueue }) as never,
      logger: createTestLogger(),
    });
    const fail = (error: string) =>
      listener?.({
        type: "agent_stream",
        agentId: "exec-1",
        event: { type: "turn_failed", provider: "codex", error },
      });
    return { fail, enqueue, archiveAgentForClient };
  }

  test("hands an executor's step back to its orchestrator and removes the executor", async () => {
    const { fail, enqueue, archiveAgentForClient } = setup({
      ...executorLabels(),
      [PARENT_AGENT_ID_LABEL]: "orch-1",
    });
    fail("You've hit your usage limit.");
    await vi.waitFor(() => expect(archiveAgentForClient).toHaveBeenCalledWith("exec-1"));
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: "orch-1",
        text: formatUsageLimitNotice({
          executorTitle: "Create beta.txt",
          provider: "codex",
          model: "sol",
        }),
      }),
    );
    expect(isModelRecentlyExhausted({ provider: "codex", model: "sol" })).toBe(true);
  });

  test("ignores other failures and agents that are not executors", async () => {
    const plain = setup({ [ORCHESTRATION_ROLE_LABEL]: "", [PARENT_AGENT_ID_LABEL]: "orch-1" });
    plain.fail("You've hit your usage limit.");
    const executor = setup({ ...executorLabels(), [PARENT_AGENT_ID_LABEL]: "orch-1" });
    executor.fail("TypeError: boom");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(plain.enqueue).not.toHaveBeenCalled();
    expect(executor.enqueue).not.toHaveBeenCalled();
    expect(executor.archiveAgentForClient).not.toHaveBeenCalled();
  });
});
