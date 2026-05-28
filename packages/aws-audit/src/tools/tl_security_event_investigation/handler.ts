import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import type { SecurityEventInvestigationParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { LookupEventsCommand, type LookupAttribute, type LookupAttributeKey } from "@aws-sdk/client-cloudtrail";

export const securityEventInvestigationHandler = async (rawParams: SecurityEventInvestigationParams, ctx: ToolContext<AwsAuditProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SecurityEventInvestigationParams;
  const hours = Math.min(params.hours ?? 24, 168);
  const startTime = new Date(Date.now() - hours * 60 * 60 * 1000);

  const lookupAttrs: LookupAttribute[] = [];
  if (params.event_name) lookupAttrs.push({ AttributeKey: "EventName" as LookupAttributeKey, AttributeValue: params.event_name });
  if (params.username) lookupAttrs.push({ AttributeKey: "Username" as LookupAttributeKey, AttributeValue: params.username });

  const resp = await ctx.provider.cloudtrail.send(new LookupEventsCommand({
    LookupAttributes: lookupAttrs.length > 0 ? lookupAttrs : undefined,
    StartTime: startTime,
    MaxResults: 50,
  }));

  const events = resp.Events ?? [];
  if (events.length === 0) {
    throw noDataError(params.event_name ?? params.username ?? "recent events", "CloudTrail events");
  }

  const headers = ["Time", "Event", "User", "SourceIP", "Error"];
  const rows: Record<string, string>[] = [];

  for (const e of events) {
    rows.push({
      Time: sanitizeForOutput(e.EventTime?.toISOString() ?? ""),
      Event: sanitizeForOutput(e.EventName ?? ""),
      User: sanitizeForOutput(e.Username ?? ""),
      SourceIP: sanitizeForOutput(e.CloudTrailEvent ? (JSON.parse(e.CloudTrailEvent) as Record<string, unknown>).sourceIPAddress as string ?? "" : ""),
      Error: sanitizeForOutput(e.CloudTrailEvent ? (JSON.parse(e.CloudTrailEvent) as Record<string, unknown>).errorCode as string ?? "" : ""),
    });
  }

  const content = `## Security Events (${rows.length}, last ${hours}h)\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, events.length, rows.length, 0);

  return {
    content: trimmed,
    hints: ["Use tl_audit_trail_health to verify the trail is healthy", "Filter by event_name for specific API calls"],
    pagination,
  };
};
