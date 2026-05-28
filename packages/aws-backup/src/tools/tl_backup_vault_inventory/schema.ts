import { z } from "zod";

export const BackupVaultInventoryInput = z.object({
  vault_name: z.string().optional().describe("Specific vault name for deep inspection."),
  limit: z.number().optional().default(20).describe("Max vaults to return (default: 20)"),
});

export type BackupVaultInventoryParams = z.infer<typeof BackupVaultInventoryInput>;
