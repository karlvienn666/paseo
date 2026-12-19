import { describe, expect, test } from "vitest";
import {
  getTeamFromLabels,
  ORCHESTRATION_ROLE_LABEL,
  orchestratorLabels,
} from "@getpaseo/protocol/agent-labels";
import type { OrchestrationPreset } from "@getpaseo/protocol/messages";
import {
  buildTeamFromPreset,
  ORCHESTRATION_PRESET_LABEL,
  presetLabels,
  readChatOrchestration,
  summarizePreset,
  validatePreset,
} from "./model";

const frontend: OrchestrationPreset = {
  id: "fe",
  name: "Frontend",
  orchestrator: { provider: "claude", model: "opus" },
  members: [{ kind: "model", provider: "antigravity", model: "neon", note: "optimization" }],
};
const fullStack: OrchestrationPreset = {
  id: "fs",
  name: "Full-stack",
  orchestrator: { provider: "claude", model: "opus" },
  members: [
    { kind: "model", provider: "codex", model: "sol", note: " backend " },
    { kind: "preset", presetId: "fe", note: "all UI" },
  ],
};
const presets = [frontend, fullStack];

describe("orchestration presets", () => {
  test("builds the team snapshot a chat carries, nesting one level", () => {
    expect(buildTeamFromPreset(fullStack, presets)).toEqual({
      name: "Full-stack",
      members: [
        { provider: "codex", model: "sol", note: "backend" },
        {
          preset: {
            name: "Frontend",
            orchestrator: { provider: "claude", model: "opus" },
            members: [{ provider: "antigravity", model: "neon", note: "optimization" }],
          },
          note: "all UI",
        },
      ],
    });
  });

  test("preserves independent thinking levels through nested team labels", () => {
    const nested = {
      ...frontend,
      orchestrator: { ...frontend.orchestrator, thinkingOptionId: "high" },
      members: [{ ...frontend.members[0]!, thinkingOptionId: "low" }],
    };
    const root = {
      ...fullStack,
      members: [{ ...fullStack.members[0]!, thinkingOptionId: "medium" }, fullStack.members[1]!],
    };
    expect(getTeamFromLabels(presetLabels(root, [root, nested]))?.members).toMatchObject([
      { thinkingOptionId: "medium" },
      {
        preset: {
          orchestrator: { thinkingOptionId: "high" },
          members: [{ thinkingOptionId: "low" }],
        },
      },
    ]);
  });

  test("labels a chat with its team and preset, and reads them back", () => {
    const labels = presetLabels(fullStack, presets);
    expect(getTeamFromLabels(labels)?.name).toBe("Full-stack");
    expect(labels[ORCHESTRATION_PRESET_LABEL]).toBe("fs");
    expect(readChatOrchestration(labels)).toMatchObject({ presetId: "fs", name: "Full-stack" });
  });

  test("reads 001 single-executor chats and ignores normal or switched-off chats", () => {
    expect(
      readChatOrchestration(orchestratorLabels({ provider: "codex", model: "m" })),
    ).toMatchObject({ presetId: null, name: null });
    expect(readChatOrchestration({})).toBeNull();
    expect(readChatOrchestration({ [ORCHESTRATION_ROLE_LABEL]: "" })).toBeNull();
  });

  test("validates name, orchestrator, members, self-reference, and depth", () => {
    expect(validatePreset(fullStack, presets)).toBeNull();
    expect(validatePreset({ ...fullStack, name: " " }, presets)).toBe("errorName");
    expect(validatePreset({ ...fullStack, orchestrator: { provider: "claude" } }, presets)).toBe(
      "errorOrchestrator",
    );
    expect(validatePreset({ ...fullStack, members: [] }, presets)).toBe("errorMembers");
    expect(
      validatePreset({ ...fullStack, members: [{ kind: "preset", presetId: "fs" }] }, presets),
    ).toBe("errorSelf");
    const top: OrchestrationPreset = {
      ...fullStack,
      id: "top",
      members: [{ kind: "preset", presetId: "fs" }],
    };
    expect(validatePreset(top, [...presets, top])).toBe("errorNesting");
    const frontendWithTeam = { ...frontend, members: [{ kind: "preset" as const, presetId: "x" }] };
    expect(validatePreset(frontendWithTeam, presets)).toBe("errorNesting");
  });

  test("summarizes a preset for its picker row", () => {
    expect(summarizePreset(fullStack, presets, (target) => target.model ?? "")).toBe(
      "opus → sol, ✦ Frontend",
    );
  });
});
