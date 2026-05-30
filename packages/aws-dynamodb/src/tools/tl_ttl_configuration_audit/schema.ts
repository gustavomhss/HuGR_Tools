import { z } from "zod";

export const TtlConfigurationAuditInput = z.object({
  table_name: z.string().max(256).optional().describe("Specific table to audit. If omitted, audits all tables."),
});

export type TtlConfigurationAuditParams = z.infer<typeof TtlConfigurationAuditInput>;
