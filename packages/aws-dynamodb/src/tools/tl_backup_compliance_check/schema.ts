import { z } from "zod";

export const BackupComplianceCheckInput = z.object({
  table_name: z.string().optional().describe("Specific table to check. If omitted, checks all tables."),
});

export type BackupComplianceCheckParams = z.infer<typeof BackupComplianceCheckInput>;
