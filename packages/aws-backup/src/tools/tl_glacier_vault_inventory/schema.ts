import { z } from "zod";

export const GlacierVaultInventoryInput = z.object({
  vault_name: z.string().optional().describe("Specific Glacier vault name for detailed info."),
  account_id: z.string().optional().default("-").describe("AWS account ID (default: current account '-')"),
  limit: z.number().optional().default(20).describe("Max vaults to return (default: 20)"),
});

export type GlacierVaultInventoryParams = z.infer<typeof GlacierVaultInventoryInput>;
