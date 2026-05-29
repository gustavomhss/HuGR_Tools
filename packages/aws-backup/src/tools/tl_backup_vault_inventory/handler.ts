import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { BackupVaultInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListBackupVaultsCommand,
  DescribeBackupVaultCommand,
  type BackupVaultListMember,
} from "@aws-sdk/client-backup";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const backupVaultInventoryHandler = async (rawParams: BackupVaultInventoryParams, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  const params = rawParams;

  // Single vault deep-dive
  if (params.vault_name) {
    const detail = await ctx.provider.backup.send(
      new DescribeBackupVaultCommand({ BackupVaultName: params.vault_name }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.BackupVaultName ?? params.vault_name);

    sections.push(`## Backup Vault: ${safeName}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.BackupVaultArn ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationDate?.toISOString() ?? "unknown")}`);
    sections.push(`Recovery Points: ${detail.NumberOfRecoveryPoints ?? 0}`);

    // Encryption
    sections.push("");
    sections.push("## Encryption");
    if (detail.EncryptionKeyArn) {
      sections.push(`KMS Key: ${sanitizeForOutput(detail.EncryptionKeyArn)}`);
      sections.push("Status: ENCRYPTED");
    } else {
      sections.push("Status: DEFAULT (AWS managed key)");
    }

    // Lock configuration
    sections.push("");
    sections.push("## Vault Lock");
    if (detail.Locked) {
      sections.push("Lock Status: LOCKED");
      sections.push(`Min Retention: ${detail.MinRetentionDays ?? "N/A"} days`);
      sections.push(`Max Retention: ${detail.MaxRetentionDays ?? "N/A"} days`);
    } else {
      sections.push("Lock Status: UNLOCKED");
    }

    // Security assessment
    sections.push("");
    sections.push("## Security Assessment");
    const issues: string[] = [];
    if (!detail.Locked) issues.push("Vault is NOT locked (recovery points can be deleted)");
    if (!detail.EncryptionKeyArn) issues.push("Using default AWS managed key (consider customer-managed KMS key)");

    if (issues.length === 0) {
      sections.push("Security: GOOD");
    } else {
      sections.push("Security: REVIEW NEEDED");
      for (const i of issues) sections.push(`  - ${i}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_recovery_point_audit to check recovery point expiry in this vault",
        "Use tl_backup_plan_compliance to verify backup plans targeting this vault",
        ...(!detail.Locked ? ["Consider enabling vault lock for compliance (WORM protection)"] : []),
      ],
      pagination,
    };
  }

  // List all vaults with pagination
  const vaults: BackupVaultListMember[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.backup.send(
      new ListBackupVaultsCommand({ MaxResults: 100, NextToken: nextToken }),
    );
    vaults.push(...(resp.BackupVaultList ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (vaults.length === 0) {
    throw noDataError("backup vaults", "this account/region");
  }

  // Summary stats
  let totalRecoveryPoints = 0;
  let lockedCount = 0;
  let encryptedCount = 0;
  for (const v of vaults) {
    totalRecoveryPoints += v.NumberOfRecoveryPoints ?? 0;
    if (v.Locked) lockedCount++;
    if (v.EncryptionKeyArn) encryptedCount++;
  }

  const sections: string[] = [];
  sections.push(`## AWS Backup Vaults (${vaults.length})`);
  sections.push("");
  sections.push(`Total Recovery Points: ${totalRecoveryPoints}`);
  sections.push(`Locked Vaults: ${lockedCount}/${vaults.length}`);
  sections.push(`Custom KMS Encryption: ${encryptedCount}/${vaults.length}`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = vaults.slice(0, maxResults);

  const headers = ["Name", "RecoveryPoints", "Locked", "Encrypted", "Created"];
  const rows = shown.map((v) => ({
    Name: sanitizeForOutput(v.BackupVaultName ?? ""),
    RecoveryPoints: `${v.NumberOfRecoveryPoints ?? 0}`,
    Locked: v.Locked ? "Yes" : "No",
    Encrypted: v.EncryptionKeyArn ? "KMS" : "Default",
    Created: sanitizeForOutput(v.CreationDate?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, vaults.length, shown.length, 0);

  const baseHints = [
    "Use tl_backup_vault_inventory with vault_name for deep inspection",
    "Use tl_backup_plan_compliance to check backup plan compliance",
    "Use tl_recovery_point_audit to check recovery point expiry",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${vaults.length} vaults processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
