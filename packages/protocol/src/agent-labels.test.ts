import { describe, expect, test } from "vitest";
import {
  getOrchestrationDepth,
  getTeamFromLabels,
  ORCHESTRATION_TEAM_LABEL,
  teamOrchestratorLabels,
  formatExecutorTarget,
  getExecutorTargetFromLabels,
  getOrchestrationRole,
  ORCHESTRATION_ROLE_LABEL,
  orchestratorLabels,
  parseExecutorTarget,
  getParentAgentIdFromLabels,
  getOpenAgentTabLabel,
  hasOpenAgentTab,
  isDelegatedAgent,
  isOpenAgentTabLabel,
  PARENT_AGENT_ID_LABEL,
} from "./agent-labels.js";

describe("agent label policy", () => {
  test("treats a non-empty parent agent label as delegation", () => {
    const labels = { [PARENT_AGENT_ID_LABEL]: " parent-agent \n" };

    expect(getParentAgentIdFromLabels(labels)).toBe("parent-agent");
    expect(isDelegatedAgent({ labels })).toBe(true);
  });

  test("ignores missing, empty, and non-string parent agent labels", () => {
    expect(isDelegatedAgent({ labels: {} })).toBe(false);
    expect(isDelegatedAgent({ labels: { [PARENT_AGENT_ID_LABEL]: "   " } })).toBe(false);
    expect(isDelegatedAgent({ labels: { [PARENT_AGENT_ID_LABEL]: 42 } })).toBe(false);
  });

  test("treats any true client-scoped open-tab label as open", () => {
    const desktopLabel = getOpenAgentTabLabel("desktop-client");
    const mobileLabel = getOpenAgentTabLabel("mobile-client");

    expect(hasOpenAgentTab({ [desktopLabel]: "false", [mobileLabel]: "true" })).toBe(true);
    expect(hasOpenAgentTab({ [desktopLabel]: "false", [mobileLabel]: "false" })).toBe(false);
    expect(hasOpenAgentTab({})).toBe(false);
  });

  test("recognizes only client-scoped open-tab labels", () => {
    expect(isOpenAgentTabLabel(getOpenAgentTabLabel("client-a"))).toBe(true);
    expect(isOpenAgentTabLabel("paseo.open-agent-tab")).toBe(false);
    expect(isOpenAgentTabLabel("custom.open-agent-tab.client-a")).toBe(false);
  });
});

describe("orchestration labels", () => {
  test("reads the orchestration role", () => {
    expect(getOrchestrationRole({ [ORCHESTRATION_ROLE_LABEL]: "orchestrator" })).toBe(
      "orchestrator",
    );
    expect(getOrchestrationRole({ [ORCHESTRATION_ROLE_LABEL]: "executor" })).toBe("executor");
    expect(getOrchestrationRole({ [ORCHESTRATION_ROLE_LABEL]: "boss" })).toBeNull();
    expect(getOrchestrationRole({})).toBeNull();
    expect(getOrchestrationRole(null)).toBeNull();
  });

  test("round-trips an executor target, including models with slashes", () => {
    const target = {
      provider: "opencode",
      model: "openrouter/anthropic/claude-sonnet",
      thinkingOptionId: "high",
    };
    expect(parseExecutorTarget(formatExecutorTarget(target))).toEqual(target);
    expect(parseExecutorTarget(formatExecutorTarget({ provider: "codex" }))).toEqual({
      provider: "codex",
    });
  });

  test("rejects malformed executor targets", () => {
    expect(parseExecutorTarget(undefined)).toBeNull();
    expect(parseExecutorTarget("codex/gpt")).toBeNull();
    expect(parseExecutorTarget('{"model":"x"}')).toBeNull();
    expect(parseExecutorTarget('{"provider":""}')).toBeNull();
    expect(parseExecutorTarget('{"provider":"codex","model":5}')).toBeNull();
  });

  test("builds orchestrator labels and reads them back", () => {
    const labels = orchestratorLabels({ provider: "codex", model: "gpt-5.4-mini" });
    expect(getOrchestrationRole(labels)).toBe("orchestrator");
    expect(getExecutorTargetFromLabels(labels)).toEqual({
      provider: "codex",
      model: "gpt-5.4-mini",
    });
  });
});

describe("orchestration teams", () => {
  const sol = { provider: "codex", model: "gpt-6.2-sol", note: "backend" };
  const neon = { provider: "antigravity", model: "gemini-4-neon", note: "optimization" };
  const frontend = {
    preset: {
      name: "Frontend",
      orchestrator: { provider: "claude", model: "opus" },
      members: [neon],
    },
    note: "all UI",
  };

  test("round-trips a team with a nested preset through labels", () => {
    const team = { name: "Full-stack", members: [sol, frontend] };
    const labels = teamOrchestratorLabels(team);
    expect(getOrchestrationRole(labels)).toBe("orchestrator");
    expect(getTeamFromLabels(labels)).toEqual(team);
    expect(getOrchestrationDepth(labels)).toBe(1);
  });

  test("rejects nesting below depth 2", () => {
    const labels = teamOrchestratorLabels({ members: [sol, frontend] }, 2);
    expect(getOrchestrationDepth(labels)).toBe(2);
    expect(getTeamFromLabels(labels)).toBeNull();
    expect(getTeamFromLabels(teamOrchestratorLabels({ members: [sol] }, 2))).toEqual({
      members: [sol],
    });
  });

  test("reads a 001 single-executor chat as a one-member team", () => {
    expect(getTeamFromLabels(orchestratorLabels({ provider: "codex", model: "m" }))).toEqual({
      members: [{ provider: "codex", model: "m" }],
    });
  });

  test("rejects malformed teams", () => {
    for (const value of ["", "[]", '{"members":[]}', '{"members":[{"provider":"codex"}]}']) {
      expect(getTeamFromLabels({ [ORCHESTRATION_TEAM_LABEL]: value })).toBeNull();
    }
  });
});
