import { z } from "zod";

export const RecoveryPointAuditInput = z.object({
  vault_name: z.string().max(256).describe("Backup vault name to audit recovery points in."),
  expiry_days_threshold: z.number().optional().default(7).describe("Flag recovery points expiring within this many days (default: 7)"),
  limit: z.number().optional().default(20).describe("Max recovery points to return (default: 20)"),
  cursor: z.string().max(1024).optional().describe("Pagination cursor returned from a prior truncated response (nextCursor value)"),
});

export type RecoveryPointAuditParams = z.infer<typeof RecoveryPointAuditInput>;
