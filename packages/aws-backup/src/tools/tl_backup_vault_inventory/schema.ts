import { z } from "zod";

export const BackupVaultInventoryInput = z.object({
  vault_name: z.string().max(256).optional().describe("Specific vault name for deep inspection."),
  limit: z.number().optional().default(20).describe("Max vaults to return (default: 20)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 vaults"),
});

export type BackupVaultInventoryParams = z.infer<typeof BackupVaultInventoryInput>;
