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
});

export type AccountCapabilityAuditParams = z.infer<typeof AccountCapabilityAuditInput>;
