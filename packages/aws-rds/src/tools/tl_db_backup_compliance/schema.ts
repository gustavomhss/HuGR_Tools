import { z } from "zod";

export const DbBackupComplianceInput = z.object({
  min_retention_days: z.number().optional().default(7).describe("Minimum acceptable backup retention in days (default: 7)"),
});

export type DbBackupComplianceParams = z.infer<typeof DbBackupComplianceInput>;
