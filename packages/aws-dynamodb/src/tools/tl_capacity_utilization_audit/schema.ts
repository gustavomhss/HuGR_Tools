import { z } from "zod";

export const CapacityUtilizationAuditInput = z.object({
  table_name: z.string().optional().describe("Specific table to audit. If omitted, audits all tables."),
});

export type CapacityUtilizationAuditParams = z.infer<typeof CapacityUtilizationAuditInput>;
