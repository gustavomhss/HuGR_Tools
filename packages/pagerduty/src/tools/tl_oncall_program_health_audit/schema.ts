import { z } from "zod";

export const OncallProgramHealthAuditInput = z.object({
  mode: z
    .string().max(256)
    .describe(
      "Audit mode: 'compliance_audit' classifies escalation policy coverage; 'burden_investigation' computes per-engineer rotation burden over a lookback window.",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Restrict audit scope to a specific team's policies and schedules. Omit to audit the entire account.",
    ),
  lookback_days: z
    .number()
    .optional()
    .default(90)
    .describe(
      "Number of past days to include in burden computation for burden_investigation mode. Defaults to 90 days.",
    ),
  cursor: z.string().optional().describe(
    "Pagination cursor — opaque token from a prior call. Internally encodes offset.",
  ),
}).strict();

export type OncallProgramHealthAuditParams = z.infer<typeof OncallProgramHealthAuditInput>;
