import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsBackupProvider } from "../../adapter/client.js";
import type { FsxFilesystemHealthParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  DescribeFileSystemsCommand,
  DescribeBackupsCommand,
} from "@aws-sdk/client-fsx";

export const fsxFilesystemHealthHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsBackupProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as FsxFilesystemHealthParams;

  // Fetch file systems
  const fsParams: { FileSystemIds?: string[]; MaxResults?: number } = {};
  if (params.filesystem_id) {
    fsParams.FileSystemIds = [params.filesystem_id];
  } else {
    fsParams.MaxResults = params.limit ?? 20;
  }

  const [fsResponse, backupsResponse] = await Promise.allSettled([
    ctx.provider.fsx.send(new DescribeFileSystemsCommand(fsParams)),
    ctx.provider.fsx.send(new DescribeBackupsCommand({
      MaxResults: 20,
      ...(params.filesystem_id ? { Filters: [{ Name: "file-system-id", Values: [params.filesystem_id] }] } : {}),
    })),
  ]);

  if (fsResponse.status === "rejected") {
    throw fsResponse.reason;
  }

  const fileSystems = fsResponse.value.FileSystems ?? [];
  const backups = backupsResponse.status === "fulfilled" ? (backupsResponse.value.Backups ?? []) : [];

  if (fileSystems.length === 0) {
    throw noDataError("FSx file systems", params.filesystem_id ? `id=${params.filesystem_id}` : "this account/region");
  }

  // Single filesystem deep-dive
  if (params.filesystem_id && fileSystems.length === 1) {
    const fs = fileSystems[0]!;

    const sections: string[] = [];
    const safeId = sanitizeForOutput(fs.FileSystemId ?? params.filesystem_id);
    const fsType = sanitizeForOutput(fs.FileSystemType ?? "unknown");
    const lifecycle = sanitizeForOutput(fs.Lifecycle ?? "unknown");

    sections.push(`## FSx File System: ${safeId}`);
    sections.push(`Type: ${fsType}`);
    sections.push(`Lifecycle: ${lifecycle}`);
    sections.push(`Storage: ${fs.StorageCapacity ?? 0} GB (${sanitizeForOutput(fs.StorageType ?? "")})`);
    sections.push(`Created: ${sanitizeForOutput(fs.CreationTime?.toISOString() ?? "unknown")}`);
    sections.push(`DNS: ${sanitizeForOutput(fs.DNSName ?? "N/A")}`);
    sections.push(`Owner: ${sanitizeForOutput(fs.OwnerId ?? "")}`);

    // VPC/Network
    sections.push("");
    sections.push("## Network");
    sections.push(`VPC: ${sanitizeForOutput(fs.VpcId ?? "N/A")}`);
    const subnetIds = fs.SubnetIds ?? [];
    sections.push(`Subnets: ${subnetIds.length}`);

    // Tags
    const tags = fs.Tags ?? [];
    if (tags.length > 0) {
      sections.push("");
      sections.push("## Tags");
      for (const t of tags.slice(0, 10)) {
        sections.push(`  ${sanitizeForOutput(t.Key ?? "")}: ${sanitizeForOutput(t.Value ?? "")}`);
      }
    }

    // Backups
    sections.push("");
    sections.push(`## Backups (${backups.length})`);
    if (backups.length > 0) {
      const latestBackup = backups[0]!;
      sections.push(`Latest Backup: ${sanitizeForOutput(latestBackup.BackupId ?? "")}`);
      sections.push(`  Status: ${sanitizeForOutput(latestBackup.Lifecycle ?? "unknown")}`);
      sections.push(`  Created: ${sanitizeForOutput(latestBackup.CreationTime?.toISOString() ?? "")}`);
      sections.push(`  Type: ${sanitizeForOutput(latestBackup.Type ?? "")}`);
    } else {
      sections.push("No backups found for this file system.");
    }

    // Health assessment
    sections.push("");
    sections.push("## Health Assessment");
    const issues: string[] = [];
    if (lifecycle !== "AVAILABLE") issues.push(`Lifecycle is ${lifecycle} (not AVAILABLE)`);
    if (backups.length === 0) issues.push("No backups found (data loss risk)");
    if (fs.FailureDetails?.Message) issues.push(`Failure: ${sanitizeForOutput(fs.FailureDetails.Message)}`);

    if (issues.length === 0) {
      sections.push("Health: HEALTHY");
    } else {
      sections.push("Health: ATTENTION NEEDED");
      for (const i of issues) sections.push(`  - ${i}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_backup_vault_inventory to check backup vault status",
        "Use tl_backup_job_status to see backup job history for FSx",
        ...(backups.length === 0 ? ["No backups found. Create a backup plan with tl_backup_plan_compliance."] : []),
      ],
      pagination,
    };
  }

  // List all file systems
  const typeCounts: Record<string, number> = {};
  const lifecycleCounts: Record<string, number> = {};
  let totalStorageGB = 0;

  for (const fs of fileSystems) {
    const t = fs.FileSystemType ?? "unknown";
    typeCounts[t] = (typeCounts[t] ?? 0) + 1;
    const l = fs.Lifecycle ?? "unknown";
    lifecycleCounts[l] = (lifecycleCounts[l] ?? 0) + 1;
    totalStorageGB += fs.StorageCapacity ?? 0;
  }

  const sections: string[] = [];
  sections.push(`## FSx File Systems (${fileSystems.length})`);
  sections.push("");

  sections.push("Type Distribution:");
  for (const [t, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${t}: ${count}`);
  }
  sections.push("");

  sections.push("Lifecycle Distribution:");
  for (const [l, count] of Object.entries(lifecycleCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${l}: ${count}`);
  }
  sections.push("");

  sections.push(`Total Storage: ${totalStorageGB} GB (${(totalStorageGB / 1024).toFixed(1)} TB)`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = fileSystems.slice(0, maxResults);

  const headers = ["ID", "Type", "Lifecycle", "StorageGB", "StorageType", "Created"];
  const rows = shown.map((fs) => ({
    ID: sanitizeForOutput(fs.FileSystemId ?? ""),
    Type: sanitizeForOutput(fs.FileSystemType ?? ""),
    Lifecycle: sanitizeForOutput(fs.Lifecycle ?? "unknown"),
    StorageGB: `${fs.StorageCapacity ?? 0}`,
    StorageType: sanitizeForOutput(fs.StorageType ?? ""),
    Created: sanitizeForOutput(fs.CreationTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, fileSystems.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_fsx_filesystem_health with filesystem_id for deep inspection",
      "Use tl_backup_job_status with resource_type='FSx' to check backup job status",
    ],
    pagination,
  };
};
