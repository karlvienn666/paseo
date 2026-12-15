import { z } from "zod";

export const FailoverReasonSchema = z.enum([
  "quota_exhausted",
  "rate_limited",
  "token_expired",
  "overloaded",
  "manual",
]);

export const FailoverTriggerSchema = z.enum(["manual", "assisted", "auto"]);

export const FailoverTargetSchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  profileId: z.string().optional(),
  provider: z.string().min(1),
  model: z.string().optional(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

export const FailoverConfigSchema = z.object({
  enabled: z.boolean().optional(),
  autoFailover: z.boolean().optional(),
  minRemainingPct: z.number().min(0).max(100).optional(),
  maxConsecutiveAutoFailovers: z.number().int().min(1).max(10).optional(),
  resumePrompt: z.string().optional(),
  chain: z.array(FailoverTargetSchema).optional(),
});

export const FailoverCandidateSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  profileId: z.string().optional(),
  provider: z.string().min(1),
  model: z.string().optional(),
  modeId: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
  available: z.boolean(),
  remainingPct: z.number().nullable().optional(),
  usedPct: z.number().nullable().optional(),
  resetsAt: z.string().nullable().optional(),
  usageStatus: z.enum(["available", "unavailable", "error", "unknown"]).optional(),
  eligible: z.boolean(),
  ineligibleReason: z.string().optional(),
  source: z.enum(["chain", "profile", "provider"]),
});

export type FailoverReason = z.infer<typeof FailoverReasonSchema>;
export type FailoverTrigger = z.infer<typeof FailoverTriggerSchema>;
export type FailoverTarget = z.infer<typeof FailoverTargetSchema>;
export type FailoverConfig = z.infer<typeof FailoverConfigSchema>;
export type FailoverCandidate = z.infer<typeof FailoverCandidateSchema>;
