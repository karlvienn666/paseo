import { describe, expect, test } from "vitest";
import { executorLabels, orchestratorLabels } from "@getpaseo/protocol/agent-labels";
import type { AgentPermissionRequest } from "../agent-sdk-types.js";
import { answerOrchestratorPermission } from "./permission-policy.js";

const orchestrator = orchestratorLabels({ provider: "codex", model: "m" });

function mcpRequest(server: string, tool: string): AgentPermissionRequest {
  return {
    id: "r1",
    provider: "claude",
    name: `mcp__${server}__${tool}`,
    kind: "tool",
    mcp: { server, tool },
  } as AgentPermissionRequest;
}

describe("answerOrchestratorPermission", () => {
  test("allows an orchestrator's Paseo delegation tools", () => {
    for (const tool of ["respond_to_permission", "create_agent", "send_agent_prompt"]) {
      expect(
        answerOrchestratorPermission({
          labels: orchestrator,
          request: mcpRequest("paseo", tool),
          autoApprove: true,
        }),
      ).toEqual({ behavior: "allow" });
    }
  });

  test("leaves everything else to a person", () => {
    const cases = [
      {
        labels: orchestrator,
        request: mcpRequest("paseo", "archive_workspace"),
        autoApprove: true,
      },
      { labels: orchestrator, request: mcpRequest("other", "create_agent"), autoApprove: true },
      { labels: executorLabels(), request: mcpRequest("paseo", "create_agent"), autoApprove: true },
      { labels: {}, request: mcpRequest("paseo", "create_agent"), autoApprove: true },
      { labels: orchestrator, request: mcpRequest("paseo", "create_agent"), autoApprove: false },
    ];
    for (const input of cases) expect(answerOrchestratorPermission(input)).toBeNull();
  });
});
