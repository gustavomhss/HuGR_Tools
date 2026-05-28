import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { DescribeLogGroupsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeLogGroupsCommand } from "@aws-sdk/client-cloudwatch-logs";

export const describeLogGroupsHandler = async (rawParams: DescribeLogGroupsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const response = await ctx.provider.logs.send(new DescribeLogGroupsCommand({
    logGroupNamePrefix: params.log_group_name_prefix,
    limit: maxItems,
  }));

  const logGroups = response.logGroups ?? [];

  if (logGroups.length === 0) {
    throw noDataError("log groups", params.log_group_name_prefix ? `prefix=${params.log_group_name_prefix}` : "this account/region");
  }

  // Total storage
  const totalBytes = logGroups.reduce((sum, lg) => sum + (lg.storedBytes ?? 0), 0);
  const noRetention = logGroups.filter(lg => lg.retentionInDays === undefined || lg.retentionInDays === null).length;

  const sections: string[] = [];
  sections.push(`## CloudWatch Log Groups (${logGroups.length})`);
  sections.push(`Total stored: ${(totalBytes / (1024 * 1024 * 1024)).toFixed(2)}GB`);
  sections.push(`Without retention policy: ${noRetention}`);
  sections.push("");

  const headers = ["Name", "StoredMB", "RetentionDays", "Created"];
  const rows = logGroups.map(lg => ({
    Name: sanitizeForOutput(lg.logGroupName ?? ""),
    StoredMB: `${((lg.storedBytes ?? 0) / (1024 * 1024)).toFixed(1)}`,
    RetentionDays: lg.retentionInDays != null ? `${lg.retentionInDays}` : "NEVER EXPIRE",
    Created: lg.creationTime ? new Date(lg.creationTime).toISOString().slice(0, 10) : "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, logGroups.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_describe_log_streams to see streams within a specific log group",
    "Use tl_filter_log_events to search for specific patterns in log events",
    "Use tl_log_group_cost_audit for cost analysis of log storage",
    ...(noRetention > 0 ? [`WARNING: ${noRetention} log group(s) have no retention policy (logs stored forever)`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
