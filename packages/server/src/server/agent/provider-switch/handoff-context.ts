import type { AgentAttachment } from "@getpaseo/protocol/messages";
import type {
  AgentPromptInput,
  AgentProvider,
  AgentTimelineItem,
  ProviderSwitchContextSummary,
} from "../agent-sdk-types.js";
import type { ProjectedTimelineRow } from "../timeline-projection.js";
import {
  curateProjectedActivityEntries,
  MAX_FORK_CONTEXT_CHARS,
  type ActivityEntry,
} from "../activity-curator.js";

export const HANDOFF_TAIL_LIMIT = 80;
export const MAX_HANDOFF_CONTEXT_CHARS = MAX_FORK_CONTEXT_CHARS;
const MAX_HANDOFF_METADATA_CHARS = 1_000;
const MAX_PINNED_GOAL_CHARS = 1_500;
const MAX_INTERRUPTED_PROMPT_CHARS = 1_500;
const MAX_FAILURE_MESSAGE_CHARS = 600;
const MAX_CHANGED_FILES = 25;
const HANDOFF_OMITTED_MARKER = "[Earlier chat history omitted]\n";
const HANDOFF_CONTEXT_KINDS: readonly AgentTimelineItem["type"][] = [
  "user_message",
  "assistant_message",
  "tool_call",
  "provider_switch",
];

type TextAgentAttachment = Extract<AgentAttachment, { type: "text" }>;

export interface TakeoverWorkspaceSnapshot {
  branch?: string | null;
  isDirty?: boolean;
  diffStat?: { additions: number; deletions: number; filesChanged?: number } | null;
  changedFiles?: readonly string[];
}

export interface ProviderSwitchTakeoverContext {
  pinnedGoal?: string | null;
  trigger?: "manual" | "assisted" | "auto";
  failureReason?: string | null;
  failureMessage?: string | null;
  interruptedPrompt?: string | null;
  workspaceSnapshot?: TakeoverWorkspaceSnapshot | null;
  recentlyTouchedFiles?: readonly string[];
}

export interface ProviderSwitchHandoffResult {
  attachment: TextAgentAttachment | null;
  summary: ProviderSwitchContextSummary;
}

function trimMetadata(
  value: string | null | undefined,
  maxChars = MAX_HANDOFF_METADATA_CHARS,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars - 1)}…` : trimmed;
}

function formatWorkspaceSnapshotSection(
  ws: TakeoverWorkspaceSnapshot | null | undefined,
): string | null {
  if (!ws) return null;
  const wsLines: string[] = [];
  if (ws.branch) wsLines.push(`Branch: ${ws.branch}`);
  if (ws.isDirty !== undefined) {
    wsLines.push(`Working tree: ${ws.isDirty ? "dirty (uncommitted changes)" : "clean"}`);
  }
  if (ws.diffStat) {
    const filesPart =
      ws.diffStat.filesChanged !== undefined ? `${ws.diffStat.filesChanged} files, ` : "";
    wsLines.push(`Diff stat: ${filesPart}+${ws.diffStat.additions} / -${ws.diffStat.deletions}`);
  }
  if (ws.changedFiles && ws.changedFiles.length > 0) {
    const capped = ws.changedFiles.slice(0, MAX_CHANGED_FILES);
    const extra = ws.changedFiles.length - capped.length;
    const list = capped.map((entry) => `- ${entry}`).join("\n");
    wsLines.push(`Changed files:\n${list}${extra > 0 ? `\n- ...and ${extra} more` : ""}`);
  }
  return wsLines.length > 0 ? `## Workspace State (Live Snapshot)\n${wsLines.join("\n")}` : null;
}

function formatTakeoverStatusSection(takeover: ProviderSwitchTakeoverContext): string | null {
  const statusLines: string[] = [];
  if (takeover.trigger) {
    statusLines.push(`Takeover mode: ${takeover.trigger}`);
  }
  if (takeover.failureReason) {
    statusLines.push(`Reason: ${takeover.failureReason}`);
  }
  const failureMessage = trimMetadata(takeover.failureMessage, MAX_FAILURE_MESSAGE_CHARS);
  if (failureMessage) {
    statusLines.push(`Previous provider error: ${failureMessage}`);
  }
  const interruptedPrompt = trimMetadata(takeover.interruptedPrompt, MAX_INTERRUPTED_PROMPT_CHARS);
  if (interruptedPrompt) {
    statusLines.push(`Interrupted user request:\n${interruptedPrompt}`);
  }
  return statusLines.length > 0 ? `## Takeover Status\n${statusLines.join("\n")}` : null;
}

function formatTakeoverContextSection(
  takeover: ProviderSwitchTakeoverContext | null | undefined,
): string | null {
  if (!takeover) return null;
  const sections: string[] = [];

  const pinnedGoal = trimMetadata(takeover.pinnedGoal, MAX_PINNED_GOAL_CHARS);
  if (pinnedGoal) {
    sections.push(`## Original Goal (Pinned)\n${pinnedGoal}`);
  }

  const statusSection = formatTakeoverStatusSection(takeover);
  if (statusSection) sections.push(statusSection);

  const wsSection = formatWorkspaceSnapshotSection(takeover.workspaceSnapshot);
  if (wsSection) sections.push(wsSection);

  if (takeover.recentlyTouchedFiles && takeover.recentlyTouchedFiles.length > 0) {
    const unique = Array.from(new Set(takeover.recentlyTouchedFiles)).slice(0, MAX_CHANGED_FILES);
    sections.push(`## Recently Touched Files\n${unique.map((file) => `- ${file}`).join("\n")}`);
  }

  return sections.length > 0 ? sections.join("\n\n") : null;
}

function wrapHandoffContextText(input: {
  body: string;
  takeoverSection?: string | null;
  fromProvider: AgentProvider;
  toProvider: AgentProvider;
  agentTitle?: string | null;
  cwd?: string | null;
}): string {
  const header = [
    `Chat history from this Exorseo/Paseo conversation before switching from ${input.fromProvider} to ${input.toProvider}.`,
  ];
  const agentTitle = trimMetadata(input.agentTitle);
  const cwd = trimMetadata(input.cwd);
  if (agentTitle) header.push(`Conversation: ${agentTitle}`);
  if (cwd) header.push(`Directory: ${cwd}`);
  const blocks: string[] = [header.join("\n")];
  if (input.takeoverSection) {
    blocks.push(input.takeoverSection);
  }
  if (input.body) {
    blocks.push(
      input.takeoverSection ? `## Recent Conversation History\n${input.body}` : input.body,
    );
  }
  return `<chat-history-summary>\n${blocks.join("\n\n")}\n</chat-history-summary>`;
}

function fitHandoffEntries(
  entries: readonly ActivityEntry[],
  budget: number,
  alreadyHasOlder: boolean,
): { body: string; includedItems: number; charBudgetTruncated: boolean } {
  const prefix = alreadyHasOlder ? HANDOFF_OMITTED_MARKER : "";
  const fullJoined = entries.map((entry) => entry.text).join("\n");
  if (prefix.length + fullJoined.length <= budget) {
    return {
      body: prefix + fullJoined,
      includedItems: entries.length,
      charBudgetTruncated: false,
    };
  }

  const selected: string[] = [];
  let remaining = Math.max(0, budget - HANDOFF_OMITTED_MARKER.length);
  for (let index = entries.length - 1; index >= 0; index--) {
    const text = entries[index]!.text;
    const size = text.length + (selected.length > 0 ? 1 : 0);
    if (size > remaining) {
      if (selected.length === 0 && remaining > 0) {
        const marker = "\n[Message truncated]\n";
        if (remaining > marker.length + 2) {
          const available = remaining - marker.length;
          const head = Math.ceil(available / 2);
          selected.push(text.slice(0, head) + marker + text.slice(-(available - head)));
        } else {
          selected.push(text.slice(0, remaining));
        }
      }
      break;
    }
    selected.push(text);
    remaining -= size;
  }

  return {
    body: HANDOFF_OMITTED_MARKER + selected.toReversed().join("\n"),
    includedItems: selected.length,
    charBudgetTruncated: true,
  };
}

export function buildProviderSwitchHandoff(input: {
  rows: readonly ProjectedTimelineRow[];
  hasOlder: boolean;
  fromProvider: AgentProvider;
  toProvider: AgentProvider;
  agentTitle?: string | null;
  cwd?: string | null;
  budgetChars?: number;
  takeoverContext?: ProviderSwitchTakeoverContext | null;
}): ProviderSwitchHandoffResult {
  const budgetChars = input.budgetChars ?? MAX_HANDOFF_CONTEXT_CHARS;
  const tailWindowExceeded = input.rows.length > HANDOFF_TAIL_LIMIT;
  const boundedRows = tailWindowExceeded ? input.rows.slice(-HANDOFF_TAIL_LIMIT) : input.rows;
  const hasOlder = input.hasOlder || tailWindowExceeded;
  const entries = curateProjectedActivityEntries(
    boundedRows.map((row) => row.item),
    {
      maxItems: 0,
      labelAssistantMessages: true,
      includeKinds: HANDOFF_CONTEXT_KINDS,
      includeExternalToolInput: false,
    },
  );
  const takeoverSection = formatTakeoverContextSection(input.takeoverContext);

  const hasConversation =
    entries.length > 0 && boundedRows.some((row) => row.item.type !== "provider_switch");
  if (!hasConversation && !hasOlder && !takeoverSection) {
    return {
      attachment: null,
      summary: {
        includedItems: 0,
        truncated: false,
        charCount: 0,
        budgetChars,
      },
    };
  }

  const wrapperOverhead =
    wrapHandoffContextText({
      body: entries.length > 0 || hasOlder ? "x" : "",
      takeoverSection,
      fromProvider: input.fromProvider,
      toProvider: input.toProvider,
      agentTitle: input.agentTitle,
      cwd: input.cwd,
    }).length - (entries.length > 0 || hasOlder ? 1 : 0);
  const bodyBudget = Math.max(0, budgetChars - wrapperOverhead);

  let fitted: { body: string; includedItems: number; charBudgetTruncated: boolean };
  if (entries.length > 0) {
    fitted = fitHandoffEntries(entries, bodyBudget, hasOlder);
  } else if (hasOlder) {
    fitted = {
      body: HANDOFF_OMITTED_MARKER.trimEnd(),
      includedItems: 0,
      charBudgetTruncated: false,
    };
  } else {
    fitted = { body: "", includedItems: 0, charBudgetTruncated: false };
  }

  const omittedReasons: string[] = [];
  if (hasOlder) omittedReasons.push("tail_window_limit");
  if (fitted.charBudgetTruncated) omittedReasons.push("char_budget");

  const text = wrapHandoffContextText({
    body: fitted.body,
    takeoverSection,
    fromProvider: input.fromProvider,
    toProvider: input.toProvider,
    agentTitle: input.agentTitle,
    cwd: input.cwd,
  });

  return {
    attachment: {
      type: "text",
      mimeType: "text/plain",
      contextKind: "chat_history",
      title: "Chat history",
      text,
    },
    summary: {
      includedItems: fitted.includedItems,
      truncated: omittedReasons.length > 0,
      charCount: text.length,
      budgetChars,
      ...(omittedReasons.length > 0 ? { omittedReasons } : {}),
    },
  };
}

export function promptHasChatHistoryAttachment(prompt: AgentPromptInput): boolean {
  if (!Array.isArray(prompt)) return false;
  return prompt.some(
    (block) =>
      block.type === "text" && "contextKind" in block && block.contextKind === "chat_history",
  );
}

export function prependHandoffAttachment(
  prompt: AgentPromptInput,
  attachment: TextAgentAttachment | null,
): AgentPromptInput {
  if (!attachment) return prompt;
  if (typeof prompt === "string") {
    return [attachment, { type: "text", text: prompt }];
  }
  if (!Array.isArray(prompt)) {
    return prompt;
  }
  return [attachment, ...prompt];
}

export function renderProviderPromptText(prompt: AgentPromptInput): string {
  if (typeof prompt === "string") return prompt;
  if (!Array.isArray(prompt)) return "";
  return prompt
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n\n")
    .trim();
}
