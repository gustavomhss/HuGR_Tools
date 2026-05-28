import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { GlacierVaultInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListVaultsCommand,
  DescribeVaultCommand,
} from "@aws-sdk/client-glacier";

export const glacierVaultInventoryHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as GlacierVaultInventoryParams;
  const accountId = params.account_id ?? "-";

  // Single vault deep-dive
  if (params.vault_name) {
    const detail = await ctx.provider.glacier.send(
      new DescribeVaultCommand({
        accountId,
        vaultName: params.vault_name,
      }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.VaultName ?? params.vault_name);

    sections.push(`## Glacier Vault: ${safeName}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.VaultARN ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationDate ?? "unknown")}`);
    sections.push(`Archives: ${detail.NumberOfArchives ?? 0}`);

    const sizeBytes = detail.SizeInBytes ?? 0;
    const sizeGB = (sizeBytes / (1024 * 1024 * 1024)).toFixed(2);
    const sizeTB = (sizeBytes / (1024 * 1024 * 1024 * 1024)).toFixed(3);
    sections.push(`Size: ${sizeGB} GB (${sizeTB} TB)`);

    sections.push(`Last Inventory: ${sanitizeForOutput(detail.LastInventoryDate ?? "never")}`);

    // Cost estimation (Glacier Standard ~$0.004/GB/mo)
    sections.push("");
    sections.push("## Cost Estimate (Glacier Standard)");
    const monthlyCost = (sizeBytes / (1024 * 1024 * 1024)) * 0.004;
    sections.push(`Storage: ~$${monthlyCost.toFixed(2)}/month`);

    // Staleness check
    sections.push("");
    sections.push("## Staleness Assessment");
    if (detail.LastInventoryDate) {
      const lastInv = new Date(detail.LastInventoryDate);
      const daysSinceInv = Math.round((Date.now() - lastInv.getTime()) / (24 * 60 * 60 * 1000));
      if (daysSinceInv > 30) {
        sections.push(`WARNING: Last inventory ${daysSinceInv} days ago. Consider initiating a new inventory.`);
      } else {
        sections.push(`Inventory is recent (${daysSinceInv} days ago).`);
      }
    } else {
      sections.push("WARNING: No inventory has ever been completed for this vault.");
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_backup_vault_inventory to see AWS Backup vaults (integrates with Glacier)",
        ...(sizeBytes === 0 ? ["Empty vault detected — consider deleting if unused"] : []),
        "Glacier retrieval takes 1-12 hours depending on tier (Expedited/Standard/Bulk)",
      ],
      pagination,
    };
  }

  // List all vaults
  const response = await ctx.provider.glacier.send(
    new ListVaultsCommand({ accountId }),
  );
  const vaults = response.VaultList ?? [];

  if (vaults.length === 0) {
    throw noDataError("glacier vaults", "this account/region");
  }

  // Summary
  let totalArchives = 0;
  let totalSizeBytes = 0;
  for (const v of vaults) {
    totalArchives += v.NumberOfArchives ?? 0;
    totalSizeBytes += v.SizeInBytes ?? 0;
  }
  const totalSizeTB = (totalSizeBytes / (1024 * 1024 * 1024 * 1024)).toFixed(3);

  const sections: string[] = [];
  sections.push(`## Glacier Vaults (${vaults.length})`);
  sections.push("");
  sections.push(`Total Archives: ${totalArchives}`);
  sections.push(`Total Size: ${totalSizeTB} TB`);
  sections.push(`Estimated Monthly Cost: ~$${((totalSizeBytes / (1024 * 1024 * 1024)) * 0.004).toFixed(2)}`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = vaults.slice(0, maxResults);

  const headers = ["Name", "Archives", "SizeGB", "Created", "LastInventory"];
  const rows = shown.map((v) => ({
    Name: sanitizeForOutput(v.VaultName ?? ""),
    Archives: `${v.NumberOfArchives ?? 0}`,
    SizeGB: `${((v.SizeInBytes ?? 0) / (1024 * 1024 * 1024)).toFixed(2)}`,
    Created: sanitizeForOutput((v.CreationDate ?? "").slice(0, 10)),
    LastInventory: sanitizeForOutput((v.LastInventoryDate ?? "never").slice(0, 10)),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, vaults.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_glacier_vault_inventory with vault_name for detailed vault info",
      "Use tl_backup_vault_inventory to see AWS Backup vaults (may overlap with Glacier)",
    ],
    pagination,
  };
};
