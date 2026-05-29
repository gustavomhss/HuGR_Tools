import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { FilesystemThroughputModeParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeFileSystemsCommand } from "@aws-sdk/client-efs";
import type { ThroughputFinding } from "./types.js";

export const filesystemThroughputModeHandler = async (
  params: FilesystemThroughputModeParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {

  const response = await ctx.provider.efs.send(new DescribeFileSystemsCommand({
    FileSystemId: params.file_system_id,
  }));

  const fileSystems = response.FileSystems ?? [];
  if (fileSystems.length === 0) {
    throw noDataError("EFS file systems", "this account/region");
  }

  const findings: ThroughputFinding[] = [];
  const modeCounts: Record<string, number> = {};

  for (const fs of fileSystems) {
    const fsId = fs.FileSystemId ?? "";
    const mode = fs.ThroughputMode ?? "unknown";
    modeCounts[mode] = (modeCounts[mode] ?? 0) + 1;

    const sizeGB = (fs.SizeInBytes?.Value ?? 0) / (1024 * 1024 * 1024);

    // Bursting mode with small file system — may run out of burst credits
    if (mode === "bursting" && sizeGB < 1) {
      findings.push({
        severity: "MEDIUM",
        fileSystemId: fsId,
        finding: `Bursting mode with only ${sizeGB.toFixed(2)}GB — low burst credit baseline (50MiB/s per TB)`,
      });
    }

    // Provisioned but small — may be overpaying
    if (mode === "provisioned" && sizeGB < 0.1) {
      findings.push({
        severity: "LOW",
        fileSystemId: fsId,
        finding: "Provisioned throughput on tiny file system — consider elastic mode for cost savings",
      });
    }

    // Elastic mode recommendation for variable workloads
    if (mode === "bursting" && sizeGB > 100) {
      findings.push({
        severity: "LOW",
        fileSystemId: fsId,
        finding: "Large file system on bursting — consider elastic mode for automatic scaling",
      });
    }
  }

  const sections: string[] = [];
  sections.push("## EFS Throughput Mode Analysis");
  sections.push("");

  sections.push("Mode Distribution:");
  for (const [mode, count] of Object.entries(modeCounts)) {
    sections.push(`  ${mode}: ${count}`);
  }
  sections.push("");

  const headers = ["FileSystemID", "Name", "ThroughputMode", "ProvisionedMiBps", "Size", "Performance"];
  const rows = fileSystems.map(fs => {
    const name = fs.Tags?.find(t => t.Key === "Name")?.Value ?? "-";
    const sizeGB = ((fs.SizeInBytes?.Value ?? 0) / (1024 * 1024 * 1024)).toFixed(2);
    return {
      FileSystemID: sanitizeForOutput(fs.FileSystemId ?? ""),
      Name: sanitizeForOutput(name),
      ThroughputMode: sanitizeForOutput(fs.ThroughputMode ?? ""),
      ProvisionedMiBps: fs.ProvisionedThroughputInMibps ? `${fs.ProvisionedThroughputInMibps}` : "-",
      Size: `${sizeGB}GB`,
      Performance: sanitizeForOutput(fs.PerformanceMode ?? ""),
    };
  });
  sections.push(formatCSV(headers, rows));

  if (findings.length > 0) {
    sections.push("");
    sections.push(`## Findings (${findings.length})`);
    for (const f of findings) {
      sections.push(`  [${f.severity}] ${sanitizeForOutput(f.fileSystemId)}: ${f.finding}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, fileSystems.length, fileSystems.length, 0);

  const hints: string[] = [
    "Bursting: 50 MiB/s per TB of storage. Burst credits accumulate when below baseline.",
    "Elastic: Auto-scales throughput, pay per use. Best for variable workloads.",
    "Provisioned: Fixed throughput. Best for predictable, high-throughput needs.",
    ...(findings.length > 0 ? [`${findings.length} throughput optimization finding(s)`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
