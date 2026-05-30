import { z } from "zod";

export const AccountCapabilityInspectorInput = z.object({
  account_id: z
    .string().max(1024)
    .describe(
      "The Stripe connected account ID (e.g., acct_xxx) to inspect for capability status and pending requirements",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("engineering")
    .describe(
      "Inspection mode: 'engineering' adds charge failure timeline for impact analysis; 'onboarding' focuses on requirements grouped by responsible party",
    ),
  charge_limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of recent charges to retrieve for failure timeline in engineering mode (1–100)",
    ),
  created_after: z
    .number()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Unix timestamp to filter charges created after this time; defaults to 7 days ago when not provided (engineering mode only)",
    ),
}).strict();

export type AccountCapabilityInspectorParams = z.infer<typeof AccountCapabilityInspectorInput>;
