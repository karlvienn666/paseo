import type { FailoverReason } from "@getpaseo/protocol/failover-config";

const TOKEN_EXPIRED_PATTERNS: readonly RegExp[] = [
  /\btoken[\s_-]*(?:has[\s_-]*)?expired\b/i,
  /\bexpired[\s_-]*(?:access[\s_-]*)?(?:token|credentials?|oauth|session)\b/i,
  /\boauth[\s_-]*(?:token[\s_-]*)?expired\b/i,
  /\binvalid[\s_-]*api[\s_-]*key\b/i,
  /\bauthentication[\s_-]*(?:error|failed|expired)\b/i,
  /\bre-?authenticate\b/i,
  /\blogin[\s_-]*(?:required|expired)\b/i,
  /\bunauthorized\b/i,
  /\bhttp\s*401\b|\bstatus[:\s]*401\b/i,
];

const QUOTA_EXHAUSTED_PATTERNS: readonly RegExp[] = [
  /\binsufficient[\s_-]*quota\b/i,
  /\bquota[\s_-]*(?:exceeded|exhausted|reached|limit)\b/i,
  /\bexceeded\s+your\s+(?:current\s+)?quota\b/i,
  /\busage[\s_-]*limit\b/i,
  /\bout\s+of\s+(?:tokens|credits|quota|usage)\b/i,
  /\btoken[\s_-]*(?:limit|quota|budget)\s*(?:reached|exceeded|exhausted|used\s*up)?\b/i,
  /\bcredit[\s_-]*balance\b/i,
  /\bspending[\s_-]*limit\b/i,
  /\bbilling[\s_-]*(?:hard[\s_-]*)?limit\b/i,
  /\bplan[\s_-]*limit\b/i,
  /\b(?:5-?hour|daily|weekly|monthly|session)\s*(?:usage\s*)?limit\b/i,
  /\bhit\s+(?:your|the)\s+(?:usage\s+|token\s+|plan\s+)?limit\b/i,
  /\blimit\s+reached\b/i,
  /\bno[\s_-]*quota\b/i,
  /\bpayment[\s_-]*required\b|\bhttp\s*402\b/i,
];

const RATE_LIMITED_PATTERNS: readonly RegExp[] = [
  /\brate[\s_-]*limit(?:ed|s)?\b/i,
  /\btoo\s+many\s+requests\b/i,
  /\bhttp\s*429\b|\bstatus[:\s]*429\b|\berror\s*429\b/i,
  /\b(?:requests|tokens)\s+per\s+(?:minute|hour|day)\b/i,
  /\bthrottl(?:ed|ing)\b/i,
  /\btry\s+again\s+(?:at|in|after|later)\b/i,
];

const OVERLOADED_PATTERNS: readonly RegExp[] = [
  /\boverloaded(?:_error)?\b/i,
  /\bhttp\s*529\b|\bstatus[:\s]*529\b/i,
  /\bat\s+capacity\b|\bserver\s+capacity\b/i,
];

/**
 * Classifies a provider error string (plus optional code/diagnostic) into a failover reason.
 * Returns `null` for ordinary code/user/tool errors that should not trigger provider failover.
 */
export function classifyFailoverError(
  error: string | null | undefined,
  code?: string | null,
  diagnostic?: string | null,
): FailoverReason | null {
  const combined = [code, error, diagnostic]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join(" | ");
  if (!combined) return null;

  if (QUOTA_EXHAUSTED_PATTERNS.some((pattern) => pattern.test(combined))) {
    return "quota_exhausted";
  }
  if (TOKEN_EXPIRED_PATTERNS.some((pattern) => pattern.test(combined))) {
    return "token_expired";
  }
  if (RATE_LIMITED_PATTERNS.some((pattern) => pattern.test(combined))) {
    return "rate_limited";
  }
  if (OVERLOADED_PATTERNS.some((pattern) => pattern.test(combined))) {
    return "overloaded";
  }
  return null;
}

export function formatFailoverReasonLabel(
  reason: FailoverReason | string | null | undefined,
): string {
  switch (reason) {
    case "quota_exhausted":
      return "quota exhausted";
    case "rate_limited":
      return "rate limited";
    case "token_expired":
      return "token expired";
    case "overloaded":
      return "provider overloaded";
    case "manual":
      return "manual takeover";
    default:
      return reason ? String(reason) : "provider switch";
  }
}
