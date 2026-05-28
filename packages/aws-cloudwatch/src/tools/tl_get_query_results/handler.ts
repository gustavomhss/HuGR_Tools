import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { GetQueryResultsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString, ToolExecutionError } from "../../formatter/errors.js";
import {
  StartQueryCommand,
  GetQueryResultsCommand,
} from "@aws-sdk/client-cloudwatch-logs";

const POLL_INTERVAL_MS = 1_000;
const MAX_POLLS = 30;

export const getQueryResultsHandler = async (rawParams: GetQueryResultsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "log_group_name", "Log group name");
  validateRequiredString(rawParams, "query_string", "Query string");

  const params = rawParams;
  const hours = params.hours ?? 1;

  const endTime = Math.floor(Date.now() / 1000);
  const startTime = endTime - hours * 60 * 60;

  // Start the query
  const startResponse = await ctx.provider.logs.send(new StartQueryCommand({
    logGroupName: params.log_group_name,
    queryString: params.query_string,
    startTime,
    endTime,
  }));

  const queryId = startResponse.queryId;
  if (!queryId) {
    throw new ToolExecutionError("query_failed", "Failed to start CloudWatch Insights query.", "Check the query syntax and log group name.");
  }

  // Poll for results
  let status = "Running";
  let results: Array<Array<{ field?: string; value?: string }>> = [];
  let polls = 0;

  while (status === "Running" || status === "Scheduled") {
    if (polls >= MAX_POLLS) {
      throw new ToolExecutionError("timeout", "Query did not complete within 30 seconds.", "Try a narrower time range or simpler query.");
    }
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    polls++;

    const pollResponse = await ctx.provider.logs.send(new GetQueryResultsCommand({
      queryId,
    }));

    status = pollResponse.status ?? "Unknown";
    results = (pollResponse.results ?? []) as Array<Array<{ field?: string; value?: string }>>;
  }

  if (status !== "Complete") {
    throw new ToolExecutionError("query_failed", `Query ended with status: ${status}`, "Check query syntax and permissions.");
  }

  if (results.length === 0) {
    throw noDataError("query results", `${params.log_group_name} (last ${hours}h)`);
  }

  // Extract column names from first result
  const columnSet = new Set<string>();
  for (const row of results) {
    for (const col of row) {
      if (col.field && col.field !== "@ptr") {
        columnSet.add(col.field);
      }
    }
  }
  const columns = [...columnSet];

  const sections: string[] = [];
  sections.push(`## Insights Query Results`);
  sections.push(`Log Group: ${sanitizeForOutput(params.log_group_name)}`);
  sections.push(`Query: ${sanitizeForOutput(params.query_string).slice(0, 100)}`);
  sections.push(`Results: ${results.length} | Range: ${hours}h`);
  sections.push("");

  const rows = results.map(row => {
    const obj: Record<string, string> = {};
    for (const col of columns) {
      const match = row.find(c => c.field === col);
      obj[col] = sanitizeForOutput(match?.value ?? "").slice(0, 80);
    }
    return obj;
  });

  sections.push(formatCSV(columns, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, results.length, rows.length, 0);

  const hints: string[] = [
    "Common Insights queries: 'stats count(*) by bin(5m)', 'filter @message like /ERROR/', 'parse @message /(?<ip>\\d+\\.\\d+\\.\\d+\\.\\d+)/'",
    "Use tl_filter_log_events for simpler pattern matching without Insights syntax",
  ];

  return { content: trimmed, hints, pagination };
};
