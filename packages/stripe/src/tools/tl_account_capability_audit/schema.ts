import { z } from "zod";

export const AccountCapabilityAuditInput = z.object({
  limit: z
    .number()
    .optional()
    .default(100)
    .describe("Maximum number of connected accounts to scan in this audit run. Range: 1-100."),
  created_after: z
    .number()
    .optional()
    .describe(
      "Unix timestamp to filter accounts created on or after this date. Useful for focusing the audit on recently onboarded accounts.",
    ),
  starting_after: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe pagination cursor — the ID of the last connected account from the previous page. Pass this to continue scanning past the truncation point.",
    ),
  ending_before: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe pagination cursor — the ID of the first account of the next page, for reverse pagination.",
    ),
}).strict();

export type AccountCapabilityAuditParams = z.infer<typeof AccountCapabilityAuditInput>;
