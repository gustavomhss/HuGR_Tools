// Logs Tool — log_to_trace (PRO tier)
// Correlates logs with distributed traces via searchLogsAdvanced
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogToTraceParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS, truncate } from "./queryHelpers.js";

interface LogToTraceRow {
  timestamp: string;
  trace_id: string;
  span_id: string;
  message: string;
  status: string;
}

export const logToTraceHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogToTraceParams;
  const detail = params.detail as DetailLevel;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = now - windowMs;
  const to = now;

  const env = params.environment;

  // Build query — always include service, env, and @trace_id:*
  const queryParts: string[] = [
    `service:${escapeQueryValue(params.service)}`,
    `env:${escapeQueryValue(env)}`,
    `@trace_id:*`,
  ];
  if (params.trace_id) {
    queryParts.push(`@trace_id:${escapeQueryValue(params.trace_id)}`);
  }
  const query = queryParts.join(" ");

  // Search logs with trace correlation
  const raw = (await ctx.provider.searchLogsAdvanced({
    filter: {
      query,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    },
    sort: "-timestamp",
    page: { limit: getMaxResults(detail) },
  })) as {
    data?: Array<{
      attributes?: {
        timestamp?: string;
        message?: string;
        status?: string;
        attributes?: {
          trace_id?: string;
          span_id?: string;
          dd?: {
            trace_id?: string;
            span_id?: string;
          };
        };
      };
    }>;
  };

  const logs = raw.data ?? [];

  // EDGE-LTT-001: No data
  if (logs.length === 0) {
    throw noDataError(params.service, params.timeframe);
  }

  // Truncate to max results
  const maxResults = getMaxResults(detail);

  // Build rows
  const rows: LogToTraceRow[] = logs.filter(Boolean).map((log) => {
    const attrs = log.attributes ?? {};
    const innerAttrs = attrs.attributes ?? {};

    // trace_id: check innerAttrs.trace_id first, then innerAttrs.dd.trace_id
    const traceId = innerAttrs.trace_id ?? innerAttrs.dd?.trace_id ?? "";

    // span_id: check innerAttrs.dd.span_id first, then innerAttrs.span_id
    const spanId = innerAttrs.dd?.span_id ?? innerAttrs.span_id ?? "";

    // Truncate message to 200 chars
    const message = truncate(attrs.message ?? "", 200);

    return {
      timestamp: attrs.timestamp ?? "",
      trace_id: traceId,
      span_id: spanId,
      message,
      status: attrs.status ?? "",
    };
  });

  // Apply row truncation
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogToTraceRow)[] = ["timestamp", "trace_id", "span_id", "message", "status"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} logs correlated with traces`
    : `Found ${rows.length} logs correlated with traces`);

  // Count unique trace IDs
  const uniqueTraceIds = new Set(rows.map((r) => r.trace_id).filter(Boolean));
  hints.push(`${uniqueTraceIds.size} unique trace IDs`);

  // Assemble output
  const header = `# log_to_trace response (${detail} mode)\n\n## Logs with Traces (${params.service}, last ${params.timeframe}, ${env})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};