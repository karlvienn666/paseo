import { getOrchestrationRole } from "@getpaseo/protocol/agent-labels";
import type { AgentPermissionRequest, AgentPermissionResponse } from "../agent-sdk-types.js";
import { PASEO_MCP_SERVER_NAME } from "../runtime-mcp-config.js";

/**
 * The Paseo tools an orchestrator needs to run its team without a person in the loop. The daemon
 * still scopes them: `respond_to_permission` and `send_agent_prompt` only reach the caller's own
 * descendants, and `create_agent` only yields team members.
 */
const DELEGATION_TOOLS: ReadonlySet<string> = new Set([
  "create_agent",
  "send_agent_prompt",
  "respond_to_permission",
  "list_pending_permissions",
  "get_agent_status",
  "get_agent_activity",
  "list_agents",
  "cancel_agent",
  "list_providers",
  "list_models",
]);

/**
 * Settings → Orchestration → "Orchestrators approve their team's requests": an orchestrator's
 * delegation tool calls are allowed without asking, so a permission request from an executor can
 * be answered by its orchestrator instead of stalling on a second approval.
 */
export function answerOrchestratorPermission(input: {
  labels: Record<string, unknown> | null | undefined;
  request: AgentPermissionRequest;
  autoApprove: boolean;
}): AgentPermissionResponse | null {
  if (!input.autoApprove) return null;
  if (getOrchestrationRole(input.labels) !== "orchestrator") return null;
  const mcp = input.request.mcp;
  if (mcp?.server !== PASEO_MCP_SERVER_NAME || !DELEGATION_TOOLS.has(mcp.tool)) return null;
  return { behavior: "allow" };
}
