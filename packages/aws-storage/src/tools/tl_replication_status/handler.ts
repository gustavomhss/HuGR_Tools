import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { ReplicationStatusParams } from "./schema.js";
import type { EFSProvider } from "../../adapter/client.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeReplicationConfigurationsCommand } from "@aws-sdk/client-efs";

export const replicationStatusHandler = async (
  params: ReplicationStatusParams,
  ctx: ToolContext<EFSProvider>,
): Promise<ToolResult> => {

  const response = await ctx.provider.efs.send(new DescribeReplicationConfigurationsCommand({
    FileSystemId: params.file_system_id,
  }));

  const replications = response.Replications ?? [];
  if (replications.length === 0) {
    throw noDataError("replication configurations", params.file_system_id ? `file system ${params.file_system_id}` : "this account/region");
  }

  let errorCount = 0;
  const statusCounts: Record<string, number> = {};

  for (const repl of replications) {
    for (const dest of repl.Destinations ?? []) {
      const status = dest.Status ?? "unknown";
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
      if (status === "ERROR" || status === "DELETING") errorCount++;
    }
  }

  const sections: string[] = [];
  sections.push(`## EFS Replication Status (${replications.length} configuration(s))`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [status, count] of Object.entries(statusCounts)) {
    sections.push(`  ${status}: ${count}`);
  }
  sections.push("");

  const headers = ["SourceFS", "SourceRegion", "DestFS", "DestRegion", "Status"];
  const rows: Record<string, string>[] = [];
  for (const repl of replications) {
    const sourceFs = repl.SourceFileSystemId ?? "";
    const sourceRegion = repl.SourceFileSystemRegion ?? "";
    for (const dest of repl.Destinations ?? []) {
      rows.push({
        SourceFS: sanitizeForOutput(sourceFs),
        SourceRegion: sanitizeForOutput(sourceRegion),
        DestFS: sanitizeForOutput(dest.FileSystemId ?? ""),
        DestRegion: sanitizeForOutput(dest.Region ?? ""),
        Status: sanitizeForOutput(dest.Status ?? ""),
      });
    }
  }
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, replications.length, replications.length, 0);

  const hints: string[] = [
    "EFS replication provides automatic, asynchronous cross-region replication",
    "Use tl_filesystem_inventory to see all file systems including replicas",
    ...(errorCount > 0 ? [`CRITICAL: ${errorCount} replication(s) in error state — investigate immediately`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
