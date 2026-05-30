import { z } from "zod";

export const RequiredFieldAuditInput = z.object({
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Filter audit to services owned by a specific team. If omitted, all services in the account are scanned.",
    ),
  query: z
    .string().max(4096)
    .optional()
    .describe(
      "Partial name search string to filter which services are included in the audit.",
    ),
}).strict();

export type RequiredFieldAuditParams = z.infer<typeof RequiredFieldAuditInput>;
