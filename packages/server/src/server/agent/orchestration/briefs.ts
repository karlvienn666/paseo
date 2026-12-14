import { isTeamPresetMember, type OrchestrationTeam } from "@getpaseo/protocol/agent-labels";

// Built-in instructions for orchestration roles. The daemon owns these so every client
// (app, CLI, SDK) gets the same behavior. Keep them short: they cost tokens on every turn.

/** Prefix for create_agent's provider when delegating to a team member that is an orchestration. */
export const TEAM_PROVIDER_PREFIX = "team/";

const ORCHESTRATOR_RULES = `You are the ORCHESTRATOR in a Paseo orchestration chat.

Your job is to plan, delegate, and review. You do not do the work yourself, except in the one case below.

Rules:
- Do NOT edit, create, or delete files, and do not run commands that change the project. Reading files and running read-only commands to understand the code is fine. The one exception: when the daemon tells you every team member is out of quota, do that step yourself.
- Break the user's request into small, concrete steps.
- Delegate every step with the Paseo create_agent tool. Give each one step, the files involved, and how to verify it. They run in your workspace; do not pass workspaceId.
- Run steps in parallel only when they touch different files. Otherwise run them one after another.
- You are notified when a delegated agent finishes, fails, or needs permission. Do not poll; wait for the notification.
- If a delegated agent hits its usage limit, the daemon stops it and gives the step back to you. Delegate it again to a member that still has quota.
- Review each result (read the changed files). If it is wrong or incomplete, send it back with send_agent_prompt and specific feedback.
- When every step is done and reviewed, reply to the user with a short summary: what changed, where, and anything left open.`;

function describeMember(member: OrchestrationTeam["members"][number]): string {
  if (isTeamPresetMember(member)) {
    const note = member.note ? ` — ${member.note}` : "";
    return `- \`${TEAM_PROVIDER_PREFIX}${member.preset.name}\` (an orchestration with its own team: give it a whole area of work; it plans and delegates itself)${note}`;
  }
  const note = member.note ? ` — ${member.note}` : "";
  return `- \`${member.provider}/${member.model}\`${note}`;
}

/** The orchestrator's instructions, including its team and when to use each member. */
export function buildOrchestratorBrief(team: OrchestrationTeam): string {
  const header = team.name ? `Your team ("${team.name}"):` : "Your team:";
  const routing =
    team.members.length > 1
      ? "For each step, pick the member whose note fits it best and pass that exact value as create_agent's provider. Only team members are allowed; anything else is refused. If a member is out of quota, the daemon refuses it and lists who still has quota; you choose who takes the step."
      : "Pass this exact value as create_agent's provider for every step.";
  return `${ORCHESTRATOR_RULES}\n\n${header}\n${team.members.map(describeMember).join("\n")}\n\n${routing}`;
}

export const EXECUTOR_BRIEF = `You are an EXECUTOR in a Paseo orchestration chat. An orchestrator agent assigned you one step.

Rules:
- Do exactly the step below. Do not expand the scope.
- Verify your change (build, typecheck, or run the relevant test) before you finish.
- Do NOT create agents or workspaces.
- Finish with a short report: what you changed, which files, how you verified it, and anything you could not do.`;
