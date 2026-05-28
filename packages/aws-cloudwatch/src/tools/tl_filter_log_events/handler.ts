import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { FilterLogEventsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";

export const filterLogEventsHandler = async (rawParams: FilterLogEventsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "log_group_name", "Log group name");

  const params = rawParams;
  const hours = params.hours ?? 1;
  const limit = params.limit ?? 100;

  const endTime = Date.now();
  const startTime = endTime - hours * 60 * 60 * 1000;

  const response = await ctx.provider.logs.send(new FilterLogEventsCommand({
    logGroupName: params.log_group_name,
    filterPattern: params.filter_pattern,
    logStreamNames: params.log_stream_names,
    startTime,
    endTime,
    limit,
  }));

  const events = response.events ?? [];

  if (events.length === 0) {
    throw noDataError(
      params.filter_pattern ? `events matching '${params.filter_pattern}'` : "log events",
      `${params.log_group_name} (last ${hours}h)`,
    );
  }

  // Stream distribution
  const streamCounts: Record<string, number> = {};
  for (const e of events) {
    const stream = e.logStreamName ?? "unknown";
    streamCounts[stream] = (streamCounts[stream] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Log Events — ${sanitizeForOutput(params.log_group_name)}`);
  if (params.filter_pattern) {
    sections.push(`Filter: ${sanitizeForOutput(params.filter_pattern)}`);
  }
  sections.push(`Events: ${events.length} | Range: ${hours}h | Streams: ${Object.keys(streamCounts).length}`);
  sections.push("");

  const headers = ["Timestamp", "Stream", "Message"];
  const rows = events.map(e => ({
    Timestamp: e.timestamp ? new Date(e.timestamp).toISOString().slice(0, 19) : "",
    Stream: sanitizeForOutput(e.logStreamName ?? "").slice(0, 40),
    Message: sanitizeForOutput(e.message ?? "").slice(0, 120),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, events.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_log_error_investigation for automated error pattern analysis",
    "Use tl_get_log_events to read full messages from a specific stream",
    "Filter patterns: 'ERROR' (keyword), '{ $.level = \"ERROR\" }' (JSON), '[ip, user, ...]' (space-delimited)",
  ];

  return { content: trimmed, hints, pagination };
};
