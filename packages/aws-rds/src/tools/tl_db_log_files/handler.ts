import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbLogFilesParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { DescribeDBLogFilesCommand } from "@aws-sdk/client-rds";

export const dbLogFilesHandler = async (
  rawParams: DbLogFilesParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "db_instance_id");
  const params = rawParams as unknown as DbLogFilesParams;

  const response = await ctx.provider.rds.send(new DescribeDBLogFilesCommand({
    DBInstanceIdentifier: params.db_instance_id,
    FilenameContains: params.filename_prefix,
    MaxRecords: Math.min(params.limit ?? 20, 100),
  }));

  const logFiles = response.DescribeDBLogFiles ?? [];

  if (logFiles.length === 0) {
    throw noDataError("log files", params.db_instance_id);
  }

  // Categorize by prefix
  const prefixCounts: Record<string, number> = {};
  let totalSizeBytes = 0;
  for (const lf of logFiles) {
    const name = lf.LogFileName ?? "";
    const prefix = name.split("/")[0] ?? "other";
    prefixCounts[prefix] = (prefixCounts[prefix] ?? 0) + 1;
    totalSizeBytes += lf.Size ?? 0;
  }

  const sections: string[] = [];
  sections.push(`## DB Log Files: ${sanitizeForOutput(params.db_instance_id)}`);
  sections.push(`Total files: ${logFiles.length} | Total size: ${(totalSizeBytes / 1024).toFixed(1)} KB`);
  sections.push("");

  sections.push("Log Categories:");
  for (const [prefix, count] of Object.entries(prefixCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${prefix}: ${count}`);
  }
  sections.push("");

  const headers = ["Filename", "SizeKB", "LastWritten"];
  const rows = logFiles.map(lf => ({
    Filename: sanitizeForOutput(lf.LogFileName ?? ""),
    SizeKB: `${((lf.Size ?? 0) / 1024).toFixed(1)}`,
    LastWritten: lf.LastWritten
      ? sanitizeForOutput(new Date(lf.LastWritten).toISOString().slice(0, 16))
      : "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, logFiles.length, logFiles.length, 0);

  const hints: string[] = [
    "Log files can be downloaded via DownloadDBLogFilePortion API",
    "Use filename_prefix to filter (e.g., 'error', 'slowquery', 'postgresql.log')",
    "Use tl_db_event_log for higher-level RDS operational events",
  ];

  return { content: trimmed, hints, pagination };
};
