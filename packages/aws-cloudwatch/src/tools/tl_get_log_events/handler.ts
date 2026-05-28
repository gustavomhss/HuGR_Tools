import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { GetLogEventsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";

export const getLogEventsHandler = async (rawParams: GetLogEventsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "log_group_name", "Log group name");
  validateRequiredString(rawParams, "log_stream_name", "Log stream name");

  const params = rawParams;
  const limit = params.limit ?? 50;

  const response = await ctx.provider.logs.send(new GetLogEventsCommand({
    logGroupName: params.log_group_name,
    logStreamName: params.log_stream_name,
    startFromHead: params.start_from_head ?? false,
    limit,
  }));

  const events = response.events ?? [];

  if (events.length === 0) {
    throw noDataError("log events", `${params.log_group_name}/${params.log_stream_name}`);
  }

  const sections: string[] = [];
  sections.push(`## Log Events — ${sanitizeForOutput(params.log_stream_name)}`);
  sections.push(`Group: ${sanitizeForOutput(params.log_group_name)}`);
  sections.push(`Events: ${events.length}`);
  sections.push("");

  const headers = ["Timestamp", "Message"];
  const rows = events.map(e => ({
    Timestamp: e.timestamp ? new Date(e.timestamp).toISOString().slice(0, 19) : "",
    Message: sanitizeForOutput(e.message ?? "").slice(0, 150),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, events.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_filter_log_events to search across multiple streams",
    "Use tl_log_error_investigation for automated error analysis",
  ];

  return { content: trimmed, hints, pagination };
};
