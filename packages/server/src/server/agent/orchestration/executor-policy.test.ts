import { describe, expect, test } from "vitest";
import {
  executorLabels,
  ORCHESTRATION_DEPTH_LABEL,
  ORCHESTRATION_ROLE_LABEL,
  ORCHESTRATION_TEAM_LABEL,
  orchestratorLabels,
  teamOrchestratorLabels,
} from "@getpaseo/protocol/agent-labels";
import type { AgentMode } from "../agent-sdk-types.js";
import { EXECUTOR_BRIEF } from "./briefs.js";
import {
  buildOrchestrationCreate,
  OrchestrationPolicyError,
  resolveOrchestrationTarget,
} from "./executor-policy.js";

const CODEX_MODES: AgentMode[] = [
  { id: "auto", label: "Default", permissionTier: "moderate" },
  { id: "full-access", label: "Full", permissionTier: "dangerous" },
];
const CLAUDE_MODES: AgentMode[] = [
  { id: "plan", label: "Plan", permissionTier: "planning" },
  { id: "default", label: "Ask", permissionTier: "safe" },
  { id: "acceptEdits", label: "Edits", permissionTier: "moderate" },
];

const sol = { provider: "codex", model: "gpt-6.2-sol", note: "backend" };
const neon = { provider: "antigravity", model: "gemini-4-neon", note: "optimization" };
const haiku = { provider: "claude", model: "haiku", note: "small edits" };
const frontend = {
  preset: {
    name: "Frontend",
    orchestrator: { provider: "claude", model: "opus" },
    members: [neon],
  },
  note: "all UI",
};
const team = teamOrchestratorLabels({ name: "Full-stack", members: [sol, haiku, frontend] });
const allAvailable = () => true;

describe("resolveOrchestrationTarget", () => {
  test("leaves creation alone for callers that are not in orchestration", () => {
    expect(
      resolveOrchestrationTarget({
        callerLabels: {},
        requestedProvider: "claude/opus",
        isAvailable: allAvailable,
      }),
    ).toEqual({ kind: "normal" });
  });

  test("routes to the requested team member", () => {
    expect(
      resolveOrchestrationTarget({
        callerLabels: team,
        requestedProvider: "claude/haiku",
        isAvailable: allAvailable,
      }),
    ).toEqual({ kind: "executor", member: haiku });
  });

  test("refuses models that are not on the team, naming the team", () => {
    expect(() =>
      resolveOrchestrationTarget({
        callerLabels: team,
        requestedProvider: "claude/opus",
        isAvailable: allAvailable,
      }),
    ).toThrow(/codex\/gpt-6.2-sol, claude\/haiku, team\/Frontend/);
  });

  test("hands an out-of-quota member back to the orchestrator with who still has quota", () => {
    expect(() =>
      resolveOrchestrationTarget({
        callerLabels: team,
        requestedProvider: "codex/gpt-6.2-sol",
        isAvailable: (member) => member.model !== "gpt-6.2-sol",
      }),
    ).toThrow(
      "codex/gpt-6.2-sol is out of quota. Delegate this step to a team member that still has quota: claude/haiku.",
    );
  });

  test("tells the orchestrator to do the step itself when every member is out of quota", () => {
    expect(() =>
      resolveOrchestrationTarget({
        callerLabels: team,
        requestedProvider: "codex/gpt-6.2-sol",
        isAvailable: () => false,
      }),
    ).toThrow(/Every team member is out of quota. Do this step yourself/);
  });

  test("resolves a nested orchestration member, but not below depth 2", () => {
    expect(
      resolveOrchestrationTarget({
        callerLabels: team,
        requestedProvider: "team/Frontend",
        isAvailable: allAvailable,
      }),
    ).toEqual({ kind: "nested", member: frontend });
    expect(() =>
      resolveOrchestrationTarget({
        callerLabels: { ...team, [ORCHESTRATION_DEPTH_LABEL]: "2" },
        requestedProvider: "team/Frontend",
        isAvailable: allAvailable,
      }),
    ).toThrow(OrchestrationPolicyError);
  });

  test("keeps 001 behavior: a single-executor chat always uses its executor", () => {
    expect(
      resolveOrchestrationTarget({
        callerLabels: orchestratorLabels({ provider: "codex", model: "gpt-5.4-mini" }),
        requestedProvider: "claude/opus",
        isAvailable: allAvailable,
      }),
    ).toEqual({
      kind: "executor",
      member: { provider: "codex", model: "gpt-5.4-mini" },
    });
  });

  test("refuses executors and orchestrators without a valid team", () => {
    for (const callerLabels of [
      executorLabels(),
      { [ORCHESTRATION_ROLE_LABEL]: "orchestrator" },
      { [ORCHESTRATION_ROLE_LABEL]: "orchestrator", [ORCHESTRATION_TEAM_LABEL]: "{}" },
    ]) {
      expect(() =>
        resolveOrchestrationTarget({
          callerLabels,
          requestedProvider: "codex/x",
          isAvailable: allAvailable,
        }),
      ).toThrow(OrchestrationPolicyError);
    }
  });
});

describe("buildOrchestrationCreate", () => {
  test("builds an executor: model, workspace, editable mode, labels, brief", () => {
    expect(
      buildOrchestrationCreate({
        target: { kind: "executor", member: sol },
        callerWorkspaceId: "ws1",
        requested: { modeId: "bypassPermissions", systemPrompt: "Use pnpm." },
        modes: CODEX_MODES,
      }),
    ).toEqual({
      kind: "executor",
      provider: "codex/gpt-6.2-sol",
      workspaceId: "ws1",
      modeId: "auto",
      labels: executorLabels(),
      systemPrompt: `Use pnpm.\n\n${EXECUTOR_BRIEF}`,
    });
  });

  test("never starts a delegated agent in a planning mode", () => {
    const result = buildOrchestrationCreate({
      target: { kind: "executor", member: haiku },
      callerWorkspaceId: "ws1",
      requested: { modeId: "plan" },
      modes: CLAUDE_MODES,
    });
    expect(result.modeId).toBe("acceptEdits");
  });

  test("builds a nested orchestrator with its own team at depth 2", () => {
    const result = buildOrchestrationCreate({
      target: { kind: "nested", member: frontend },
      callerWorkspaceId: "ws1",
      requested: {},
      modes: CLAUDE_MODES,
    });
    expect(result).toMatchObject({
      kind: "nested",
      provider: "claude/opus",
      workspaceId: "ws1",
      labels: teamOrchestratorLabels({ name: "Frontend", members: [neon] }, 2),
    });
    expect(result.systemPrompt).toContain("`antigravity/gemini-4-neon` — optimization");
  });
});
