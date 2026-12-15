import { describe, expect, test } from "vitest";
import {
  executorLabels,
  ORCHESTRATION_ROLE_LABEL,
  orchestratorLabels,
  teamOrchestratorLabels,
} from "@getpaseo/protocol/agent-labels";
import { buildOrchestratorBrief } from "./briefs.js";
import { OrchestrationPolicyError } from "./executor-policy.js";
import {
  consumePendingOrchestratorBrief,
  ORCHESTRATION_BRIEF_LABEL,
  orchestrationSwitchLabels,
  orchestratorSystemPrompt,
  withOrchestratorBriefPrefix,
} from "./orchestrator-session.js";

const BRIEF = buildOrchestratorBrief({ members: [{ provider: "codex", model: "gpt-5.4-mini" }] });

describe("orchestratorSystemPrompt", () => {
  const labels = orchestratorLabels({ provider: "codex", model: "gpt-5.4-mini" });

  test("adds the brief for an orchestrator, after its own system prompt", () => {
    expect(orchestratorSystemPrompt({ labels, systemPrompt: undefined })).toBe(BRIEF);
    expect(orchestratorSystemPrompt({ labels, systemPrompt: "Be terse." })).toBe(
      `Be terse.\n\n${BRIEF}`,
    );
  });

  test("leaves other agents alone", () => {
    expect(orchestratorSystemPrompt({ labels: {}, systemPrompt: "x" })).toBeUndefined();
    expect(
      orchestratorSystemPrompt({ labels: executorLabels(), systemPrompt: "x" }),
    ).toBeUndefined();
  });

  test("refuses an orchestrator without an executor model", () => {
    expect(() =>
      orchestratorSystemPrompt({
        labels: { [ORCHESTRATION_ROLE_LABEL]: "orchestrator" },
        systemPrompt: undefined,
      }),
    ).toThrow(OrchestrationPolicyError);
  });

  test("prefixes the brief in front of a prompt", () => {
    const prefixed = withOrchestratorBriefPrefix("Add dark mode.", BRIEF);
    expect(prefixed.startsWith(BRIEF)).toBe(true);
    expect(prefixed.endsWith("Add dark mode.")).toBe(true);
  });
});

describe("switching an existing chat into orchestration", () => {
  const on = orchestratorLabels({ provider: "codex", model: "gpt-5.4-mini" });

  test("marks the brief pending when a chat becomes an orchestrator", () => {
    expect(orchestrationSwitchLabels({ previousLabels: {}, patch: on })).toEqual({
      ...on,
      [ORCHESTRATION_BRIEF_LABEL]: "pending",
    });
  });

  test("resends the brief when the executor changes, but not for an identical patch", () => {
    const patch = orchestratorLabels({ provider: "claude", model: "sonnet" });
    expect(orchestrationSwitchLabels({ previousLabels: on, patch })).toEqual({
      ...patch,
      [ORCHESTRATION_BRIEF_LABEL]: "pending",
    });
    expect(orchestrationSwitchLabels({ previousLabels: on, patch: on })).toEqual(on);
  });

  test("clears a pending brief when orchestration is turned off", () => {
    expect(
      orchestrationSwitchLabels({ previousLabels: on, patch: { [ORCHESTRATION_ROLE_LABEL]: "" } }),
    ).toEqual({ [ORCHESTRATION_ROLE_LABEL]: "", [ORCHESTRATION_BRIEF_LABEL]: "" });
  });

  test("passes unrelated label patches through", () => {
    expect(orchestrationSwitchLabels({ previousLabels: on, patch: { team: "a" } })).toEqual({
      team: "a",
    });
  });

  test("refuses switching on without an executor model", () => {
    expect(() =>
      orchestrationSwitchLabels({
        previousLabels: {},
        patch: { [ORCHESTRATION_ROLE_LABEL]: "orchestrator" },
      }),
    ).toThrow(OrchestrationPolicyError);
  });

  test("puts a pending brief in front of the next prompt exactly once", async () => {
    let labels: Record<string, string> = { ...on, [ORCHESTRATION_BRIEF_LABEL]: "pending" };
    const agents = {
      getAgent: () => ({ labels }),
      setLabels: async (_id: string, patch: Record<string, string>) => {
        labels = { ...labels, ...patch };
      },
    };

    const first = await consumePendingOrchestratorBrief(agents, "a1", "Add dark mode.");
    const second = await consumePendingOrchestratorBrief(agents, "a1", "Next.");

    expect(first).toBe(withOrchestratorBriefPrefix("Add dark mode.", BRIEF));
    expect(second).toBe("Next.");
    expect(labels[ORCHESTRATION_BRIEF_LABEL]).toBe("sent");
  });
});

describe("orchestration availability (Settings → Agent tools → Orchestration)", () => {
  const on = orchestratorLabels({ provider: "codex", model: "gpt-5.4-mini" });

  test("refuses creating or switching into orchestration when it is off", () => {
    expect(() =>
      orchestratorSystemPrompt({ labels: on, systemPrompt: undefined, enabled: false }),
    ).toThrow(/turned off/);
    expect(() =>
      orchestrationSwitchLabels({ previousLabels: {}, patch: on, enabled: false }),
    ).toThrow(/turned off/);
  });

  test("still lets a chat switch orchestration off while it is disabled", () => {
    expect(
      orchestrationSwitchLabels({
        previousLabels: on,
        patch: { [ORCHESTRATION_ROLE_LABEL]: "" },
        enabled: false,
      }),
    ).toEqual({ [ORCHESTRATION_ROLE_LABEL]: "", [ORCHESTRATION_BRIEF_LABEL]: "" });
  });

  test("resends the brief when the chat switches to another team", () => {
    const team = teamOrchestratorLabels({ members: [{ provider: "claude", model: "haiku" }] });
    expect(orchestrationSwitchLabels({ previousLabels: on, patch: team })).toEqual({
      ...team,
      [ORCHESTRATION_BRIEF_LABEL]: "pending",
    });
  });
});
