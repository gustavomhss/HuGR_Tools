import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { FilesystemInventoryParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeFileSystemsCommand } from "@aws-sdk/client-efs";

export const filesystemInventoryHandler = async (
  params: FilesystemInventoryParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {

  const response = await ctx.provider.efs.send(new DescribeFileSystemsCommand({
    FileSystemId: params.file_system_id,
  }));

  const fileSystems = response.FileSystems ?? [];
  if (fileSystems.length === 0) {
    throw noDataError("EFS file systems", "this account/region");
  }

  let totalSizeGB = 0;
  let encryptedCount = 0;
  const throughputCounts: Record<string, number> = {};
  const perfCounts: Record<string, number> = {};

  for (const fs of fileSystems) {
    const sizeBytes = fs.SizeInBytes?.Value ?? 0;
    totalSizeGB += sizeBytes / (1024 * 1024 * 1024);
    if (fs.Encrypted) encryptedCount++;
    const tm = fs.ThroughputMode ?? "unknown";
    throughputCounts[tm] = (throughputCounts[tm] ?? 0) + 1;
    const pm = fs.PerformanceMode ?? "unknown";
    perfCounts[pm] = (perfCounts[pm] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## EFS File Systems (${fileSystems.length})`);
  sections.push(`Total size: ${totalSizeGB.toFixed(2)}GB | Encrypted: ${encryptedCount}/${fileSystems.length}`);
  sections.push("");

  sections.push("Throughput Mode:");
  for (const [mode, count] of Object.entries(throughputCounts)) {
    sections.push(`  ${mode}: ${count}`);
  }
  sections.push("Performance Mode:");
  for (const [mode, count] of Object.entries(perfCounts)) {
    sections.push(`  ${mode}: ${count}`);
  }
  sections.push("");

  const headers = ["FileSystemID", "Name", "State", "Size", "Throughput", "Performance", "Encrypted", "MountTargets"];
  const rows = fileSystems.map(fs => {
    const name = fs.Tags?.find(t => t.Key === "Name")?.Value ?? "-";
    const sizeGB = ((fs.SizeInBytes?.Value ?? 0) / (1024 * 1024 * 1024)).toFixed(2);
    return {
      FileSystemID: sanitizeForOutput(fs.FileSystemId ?? ""),
      Name: sanitizeForOutput(name),
      State: sanitizeForOutput(fs.LifeCycleState ?? ""),
      Size: `${sizeGB}GB`,
      Throughput: sanitizeForOutput(fs.ThroughputMode ?? ""),
      Performance: sanitizeForOutput(fs.PerformanceMode ?? ""),
      Encrypted: fs.Encrypted ? "yes" : "NO",
      MountTargets: `${fs.NumberOfMountTargets ?? 0}`,
    };
  });
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, fileSystems.length, fileSystems.length, 0);

  const unencrypted = fileSystems.length - encryptedCount;
  const hints: string[] = [
    "Use tl_mount_target_health to inspect mount targets and security groups",
    "Use tl_filesystem_throughput_mode to check throughput optimization opportunities",
    "Use tl_access_point_audit to review access points for each file system",
    ...(unencrypted > 0 ? [`WARNING: ${unencrypted} file system(s) are NOT encrypted at rest`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
