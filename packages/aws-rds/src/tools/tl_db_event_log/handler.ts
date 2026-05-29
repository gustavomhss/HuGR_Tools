import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbEventLogParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeEventsCommand } from "@aws-sdk/client-rds";

export const dbEventLogHandler = async (
  rawParams: DbEventLogParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbEventLogParams;
  const duration = params.duration_minutes ?? 1440;

  const response = await ctx.provider.rds.send(new DescribeEventsCommand({
    SourceIdentifier: params.source_id,
    SourceType: params.source_type,
    Duration: duration,
    MaxRecords: Math.min(params.limit ?? 50, 100),
  }));

  const events = response.Events ?? [];

  if (events.length === 0) {
    throw noDataError("events", params.source_id ?? `last ${duration} minutes`);
  }

  // Category distribution
  const categoryCounts: Record<string, number> = {};
  const sourceTypeCounts: Record<string, number> = {};
  for (const evt of events) {
    const cat = evt.EventCategories?.[0] ?? "uncategorized";
    categoryCounts[cat] = (categoryCounts[cat] ?? 0) + 1;
    const st = evt.SourceType ?? "unknown";
    sourceTypeCounts[st] = (sourceTypeCounts[st] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## RDS Events (${events.length}, last ${duration}m)`);
  sections.push("");

  sections.push("Category Distribution:");
  for (const [cat, count] of Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${cat}: ${count}`);
  }
  sections.push("");

  const headers = ["Time", "Source", "SourceType", "Category", "Message"];
  const rows = events.map(evt => ({
    Time: evt.Date ? sanitizeForOutput(evt.Date.toISOString().slice(0, 16)) : "N/A",
    Source: sanitizeForOutput(evt.SourceIdentifier ?? ""),
    SourceType: sanitizeForOutput(evt.SourceType ?? ""),
    Category: sanitizeForOutput(evt.EventCategories?.[0] ?? ""),
    Message: sanitizeForOutput(evt.Message ?? "").slice(0, 80),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, events.length, events.length, 0);

  const hints: string[] = [
    "Use tl_db_instance_health for detailed instance health including events",
    "Filter by source_type to narrow results (db-instance, db-cluster, etc.)",
    "Increase duration_minutes to search further back in time",
  ];

  return { content: trimmed, hints, pagination };
};
