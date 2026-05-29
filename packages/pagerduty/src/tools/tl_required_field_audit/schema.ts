import { z } from "zod";

export const RequiredFieldAuditInput = z.object({
  team_id: z
    .string()
    .optional()
    .describe(
      "Filter audit to services owned by a specific team. If omitted, all services in the account are scanned.",
    ),
  query: z
    .string()
    .optional()
    .describe(
      "Partial name search string to filter which services are included in the audit.",
    ),
}).strict();

export type RequiredFieldAuditParams = z.infer<typeof RequiredFieldAuditInput>;
