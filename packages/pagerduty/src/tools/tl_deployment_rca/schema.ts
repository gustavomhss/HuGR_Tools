import { z } from "zod";

export const DeploymentRcaInput = z.object({
  incident_id: z
    .string().max(1024)
    .describe("The PagerDuty incident ID to analyze for root cause (e.g., 'Q1234ABCD')"),
  mode: z
    .string().max(256)
    .describe(
      "Analysis mode: CORRELATION (ML change event correlation) or TIMELINE (deployment window reconstruction)",
    ),
  lookback_hours: z
    .number()
    .optional()
    .default(24)
    .describe(
      "Hours before and after incident creation to search for change events in TIMELINE mode",
    ),
  baseline_days: z
    .number()
    .optional()
    .default(30)
    .describe(
      "Number of days to use when computing the MTTR baseline for the affected service",
    ),
}).strict();

export type DeploymentRcaParams = z.infer<typeof DeploymentRcaInput>;
