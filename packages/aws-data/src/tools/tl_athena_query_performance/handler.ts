import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { AthenaQueryPerformanceParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  ListQueryExecutionsCommand,
  BatchGetQueryExecutionCommand,
} from "@aws-sdk/client-athena";

export const athenaQueryPerformanceHandler = async (rawParams: AthenaQueryPerformanceParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const workgroup = params.workgroup ?? "primary";
  const maxItems = params.limit ?? 20;

  // List recent query execution IDs
  const listResp = await ctx.provider.athena.send(
    new ListQueryExecutionsCommand({ WorkGroup: workgroup, MaxResults: Math.min(maxItems, 50) }),
  );
  const queryIds = listResp.QueryExecutionIds ?? [];

  if (queryIds.length === 0) {
    throw noDataError("query executions", `workgroup=${workgroup}`);
  }

  // Batch get query details (max 50 per call)
  const batchResp = await ctx.provider.athena.send(
    new BatchGetQueryExecutionCommand({ QueryExecutionIds: queryIds.slice(0, 50) }),
  );
  const executions = batchResp.QueryExecutions ?? [];

  if (executions.length === 0) {
    throw noDataError("query execution details", `workgroup=${workgroup}`);
  }

  // Aggregate stats
  const stateCounts: Record<string, number> = {};
  let totalScanned = 0;
  let totalRuntime = 0;
  let failedCount = 0;

  for (const exec of executions) {
    const state = exec.Status?.State ?? "UNKNOWN";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
    totalScanned += exec.Statistics?.DataScannedInBytes ?? 0;
    totalRuntime += exec.Statistics?.EngineExecutionTimeInMillis ?? 0;
    if (state === "FAILED") failedCount++;
  }

  const sections: string[] = [];
  sections.push(`## Athena Query Performance — ${sanitizeForOutput(workgroup)} (${executions.length} queries)`);
  sections.push("");

  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  const totalScannedGB = (totalScanned / (1024 * 1024 * 1024)).toFixed(2);
  const avgRuntimeSec = executions.length > 0 ? (totalRuntime / executions.length / 1000).toFixed(1) : "0";
  const estCost = (totalScanned / (1024 * 1024 * 1024 * 1024) * 5).toFixed(4); // $5/TB

  sections.push(`Total Data Scanned: ${totalScannedGB} GB (~$${estCost} est.)`);
  sections.push(`Avg Runtime: ${avgRuntimeSec}s`);
  sections.push("");

  // Query table
  const shown = executions.slice(0, maxItems);
  const headers = ["QueryId", "State", "Database", "ScannedMB", "RuntimeMs", "Query"];
  const rows = shown.map(exec => {
    const scannedMB = ((exec.Statistics?.DataScannedInBytes ?? 0) / (1024 * 1024)).toFixed(1);
    const runtimeMs = String(exec.Statistics?.EngineExecutionTimeInMillis ?? 0);
    const query = exec.Query ?? "";
    const shortQuery = query.replace(/\s+/g, " ").slice(0, 60);

    return {
      QueryId: sanitizeForOutput((exec.QueryExecutionId ?? "").slice(0, 12)),
      State: sanitizeForOutput(exec.Status?.State ?? "UNKNOWN"),
      Database: sanitizeForOutput(exec.QueryExecutionContext?.Database ?? "N/A"),
      ScannedMB: scannedMB,
      RuntimeMs: runtimeMs,
      Query: sanitizeForOutput(shortQuery),
    };
  });

  sections.push(formatCSV(headers, rows));

  // Expensive query warnings
  const expensiveQueries = executions.filter(
    e => (e.Statistics?.DataScannedInBytes ?? 0) > 1024 * 1024 * 1024, // > 1GB
  );
  if (expensiveQueries.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${expensiveQueries.length} query/queries scanned >1GB — consider partitioning or column pruning`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, executions.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_athena_workgroup_usage to check workgroup cost controls",
    "Use tl_glue_catalog_audit to see table schemas and partitioning",
    ...(failedCount > 0 ? [`${failedCount} queries FAILED — check Status.StateChangeReason for details`] : []),
    ...(expensiveQueries.length > 0 ? ["Consider adding partitions or using columnar formats (Parquet/ORC) to reduce scan size"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
