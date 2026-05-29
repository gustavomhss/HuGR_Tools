import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { FilesystemBackupComplianceParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeBackupPolicyCommand } from "@aws-sdk/client-efs";

export const filesystemBackupComplianceHandler = async (
  params: FilesystemBackupComplianceParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {
  const p = params as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "file_system_id");

  const response = await ctx.provider.efs.send(new DescribeBackupPolicyCommand({
    FileSystemId: params.file_system_id,
  }));

  const backupPolicy = response.BackupPolicy;
  const status = backupPolicy?.Status ?? "DISABLED";
  const enabled = status === "ENABLED" || status === "ENABLING";

  const sections: string[] = [];
  sections.push(`## Backup Compliance for ${sanitizeForOutput(params.file_system_id)}`);
  sections.push("");
  sections.push(`Automatic Backup: ${sanitizeForOutput(status)}`);
  sections.push(`Compliant: ${enabled ? "YES" : "NO"}`);
  sections.push("");

  if (!enabled) {
    sections.push("WARNING: Automatic backups are NOT enabled for this file system.");
    sections.push("This means no AWS Backup recovery points are being created automatically.");
    sections.push("");
    sections.push("Recommendation:");
    sections.push("  1. Enable automatic backups via AWS Backup");
    sections.push("  2. Or configure a custom backup plan with appropriate retention");
    sections.push("  3. Verify RPO/RTO requirements with your compliance team");
  } else {
    sections.push("Automatic backups are enabled. AWS Backup creates daily recovery points.");
    sections.push("Default retention: 35 days (configurable via AWS Backup plan).");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  const hints: string[] = [
    "Use tl_replication_status to check cross-region replication as additional DR strategy",
    "Use tl_filesystem_lifecycle_policy to review storage class transitions",
    ...(!enabled ? ["CRITICAL: Enable automatic backups for data protection compliance"] : []),
    ...(enabled ? ["Verify backup retention meets your RPO requirements"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
