import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { RecoveryPointAuditParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListRecoveryPointsByBackupVaultCommand,
  type RecoveryPointByBackupVault,
} from "@aws-sdk/client-backup";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const recoveryPointAuditHandler = async (rawParams: RecoveryPointAuditParams, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams as Record<string, unknown>, "vault_name");
  const params = rawParams;

  const points: RecoveryPointByBackupVault[] = [];
  let nextToken: string | undefined;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.backup.send(
      new ListRecoveryPointsByBackupVaultCommand({
        BackupVaultName: params.vault_name,
        MaxResults: 100,
        NextToken: nextToken,
      }),
    );
    points.push(...(resp.RecoveryPoints ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (points.length === 0) {
    throw noDataError("recovery points", `vault=${params.vault_name}`);
  }

  const now = new Date();
  const thresholdMs = (params.expiry_days_threshold ?? 7) * 24 * 60 * 60 * 1000;

  // Analysis
  const statusCounts: Record<string, number> = {};
  const resourceTypeCounts: Record<string, number> = {};
  let totalSizeBytes = 0;
  let encryptedCount = 0;
  const expiringSoon: Array<{ arn: string; expiresIn: number; resource: string }> = [];
  const expired: string[] = [];

  for (const rp of points) {
    const s = rp.Status ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
    const rt = rp.ResourceType ?? "unknown";
    resourceTypeCounts[rt] = (resourceTypeCounts[rt] ?? 0) + 1;
    totalSizeBytes += rp.BackupSizeInBytes ?? 0;
    if (rp.IsEncrypted) encryptedCount++;

    if (rp.CalculatedLifecycle?.DeleteAt) {
      const deleteAt = rp.CalculatedLifecycle.DeleteAt;
      const diffMs = deleteAt.getTime() - now.getTime();
      const diffDays = Math.round(diffMs / (24 * 60 * 60 * 1000));

      if (diffMs < 0) {
        expired.push(sanitizeForOutput(rp.RecoveryPointArn ?? "").slice(0, 60));
      } else if (diffMs < thresholdMs) {
        expiringSoon.push({
          arn: sanitizeForOutput(rp.RecoveryPointArn ?? "").slice(0, 60),
          expiresIn: diffDays,
          resource: sanitizeForOutput(rp.ResourceType ?? ""),
        });
      }
    }
  }

  const sections: string[] = [];
  sections.push(`## Recovery Points in ${sanitizeForOutput(params.vault_name)} (${points.length})`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  sections.push("Resource Type Distribution:");
  for (const [rt, count] of Object.entries(resourceTypeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${rt}: ${count}`);
  }
  sections.push("");

  const totalSizeGB = (totalSizeBytes / (1024 * 1024 * 1024)).toFixed(2);
  sections.push(`Total Size: ${totalSizeGB} GB`);
  sections.push(`Encrypted: ${encryptedCount}/${points.length}`);
  sections.push("");

  // Expiry alerts
  sections.push("## Expiry Audit");
  if (expired.length > 0) {
    sections.push(`EXPIRED (${expired.length}):`);
    for (const e of expired.slice(0, 3)) sections.push(`  - ${e}`);
    if (expired.length > 3) sections.push(`  ... and ${expired.length - 3} more`);
  }
  if (expiringSoon.length > 0) {
    sections.push(`EXPIRING SOON within ${params.expiry_days_threshold ?? 7} days (${expiringSoon.length}):`);
    for (const e of expiringSoon.slice(0, 5)) {
      sections.push(`  - ${e.resource}: ${e.arn} (${e.expiresIn} days)`);
    }
    if (expiringSoon.length > 5) sections.push(`  ... and ${expiringSoon.length - 5} more`);
  }
  if (expired.length === 0 && expiringSoon.length === 0) {
    sections.push("No recovery points expiring soon. All clear.");
  }
  sections.push("");

  // Table
  const maxResults = getMaxResults("concise");
  const shown = points.slice(0, maxResults);

  const headers = ["ResourceType", "Status", "SizeMB", "Encrypted", "Created"];
  const rows = shown.map((rp) => ({
    ResourceType: sanitizeForOutput(rp.ResourceType ?? ""),
    Status: sanitizeForOutput(rp.Status ?? "unknown"),
    SizeMB: `${((rp.BackupSizeInBytes ?? 0) / (1024 * 1024)).toFixed(0)}`,
    Encrypted: rp.IsEncrypted ? "Yes" : "No",
    Created: sanitizeForOutput(rp.CreationDate?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, points.length, shown.length, 0);

  const baseHints = [
    ...(expiringSoon.length > 0 ? [`${expiringSoon.length} recovery point(s) expiring within ${params.expiry_days_threshold ?? 7} days`] : []),
    ...(expired.length > 0 ? [`${expired.length} recovery point(s) already expired`] : []),
    "Use tl_backup_vault_inventory to check vault lock and encryption settings",
    "Use tl_backup_plan_compliance to verify retention policies match requirements",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — only first ${MAX_PAGES * 100} items processed. Refine filters or paginate via the AWS console for the rest.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
