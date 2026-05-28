import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { DescribeLogStreamsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { DescribeLogStreamsCommand } from "@aws-sdk/client-cloudwatch-logs";

export const describeLogStreamsHandler = async (rawParams: DescribeLogStreamsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "log_group_name", "Log group name");

  const params = rawParams;

  const response = await ctx.provider.logs.send(new DescribeLogStreamsCommand({
    logGroupName: params.log_group_name,
    orderBy: (params.order_by ?? "LastEventTime") as "LogStreamName" | "LastEventTime",
    descending: params.descending ?? true,
    limit: params.limit ?? 25,
  }));

  const streams = response.logStreams ?? [];

  if (streams.length === 0) {
    throw noDataError("log streams", params.log_group_name);
  }

  const totalBytes = streams.reduce((sum, s) => sum + (s.storedBytes ?? 0), 0);

  const sections: string[] = [];
  sections.push(`## Log Streams for ${sanitizeForOutput(params.log_group_name)} (${streams.length})`);
  sections.push(`Total stored: ${(totalBytes / (1024 * 1024)).toFixed(1)}MB`);
  sections.push("");

  const headers = ["StreamName", "StoredKB", "FirstEvent", "LastEvent"];
  const rows = streams.map(s => ({
    StreamName: sanitizeForOutput(s.logStreamName ?? "").slice(0, 60),
    StoredKB: `${((s.storedBytes ?? 0) / 1024).toFixed(1)}`,
    FirstEvent: s.firstEventTimestamp ? new Date(s.firstEventTimestamp).toISOString().slice(0, 19) : "N/A",
    LastEvent: s.lastEventTimestamp ? new Date(s.lastEventTimestamp).toISOString().slice(0, 19) : "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, streams.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_filter_log_events to search for patterns across streams",
    "Use tl_get_log_events to read events from a specific stream",
  ];

  return { content: trimmed, hints, pagination };
};
