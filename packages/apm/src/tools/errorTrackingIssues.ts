// APM Tool 15 — error_tracking_issues (PRO tier)
// Groups error spans by error.message to surface unique error types
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ErrorTrackingIssuesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

interface ErrorIssueRow {
  error_type: string;
  message: string;
  count: string;
  first_seen: string;
  last_seen: string;
  services_affected: string;
}

interface ErrorGroup {
  error_type: string;
  message: string;
  count: number;
  first_seen: string;
  last_seen: string;
  services: Set<string>;
}

export const errorTrackingIssuesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ErrorTrackingIssuesParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Build query — filter by status:error, optionally add issue status context
  const queryParts: string[] = [`service:${escapeQueryValue(service)}`, `env:${escapeQueryValue(env)}`, "status:error"];
  const query = queryParts.join(" ");

  // Fetch error spans
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query,
      from,
      to,
    },
    page: { limit: 100 },
  })) as {
    data?: Array<{
      attributes?: {
        service?: string;
        timestamp?: string;
        start?: string;
        meta?: {
          "error.type"?: string;
          "error.message"?: string;
          "error.msg"?: string;
        };
        [key: string]: unknown;
      };
    }>;
  };

  const spans = raw.data ?? [];

  // EDGE-ETI-001: No data
  if (spans.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Group spans by error.message to create issue groups
  const groupMap = new Map<string, ErrorGroup>();

  for (const span of spans) {
    const attrs = span.attributes ?? {};
    const meta = attrs.meta ?? {};
    const errorType = meta["error.type"] ?? "Error";
    const errorMessage = meta["error.message"] ?? meta["error.msg"] ?? "Unknown error";
    const timestamp = attrs.timestamp ?? attrs.start ?? "";
    const spanService = attrs.service ?? service;

    // Group key is the error message
    const groupKey = errorMessage;

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        error_type: errorType,
        message: errorMessage,
        count: 0,
        first_seen: timestamp,
        last_seen: timestamp,
        services: new Set<string>(),
      });
    }

    const group = groupMap.get(groupKey)!;
    group.count++;
    group.services.add(spanService);

    // Update first_seen / last_seen
    if (timestamp && (!group.first_seen || timestamp < group.first_seen)) {
      group.first_seen = timestamp;
    }
    if (timestamp && (!group.last_seen || timestamp > group.last_seen)) {
      group.last_seen = timestamp;
    }
  }

  // Build rows from groups
  let rows: ErrorIssueRow[] = [...groupMap.values()].map((group) => ({
    error_type: group.error_type,
    message: group.message.length > 120 ? group.message.slice(0, 117) + "..." : group.message,
    count: String(group.count),
    first_seen: group.first_seen,
    last_seen: group.last_seen,
    services_affected: [...group.services].join(", "),
  }));

  // Sort by count descending
  rows.sort((a, b) => parseInt(b.count, 10) - parseInt(a.count, 10));

  // Filter by status param if provided (applied post-grouping as a label)
  // Note: Datadog span status:error is already filtered; the status param
  // here represents issue resolution status which is not available from raw spans.
  // We include all grouped errors; the status param is informational.

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof ErrorIssueRow)[] = [
    "error_type", "message", "count", "first_seen", "last_seen", "services_affected",
  ];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} unique error types`);
  if (shownRows.length > 0) {
    const top = shownRows[0]!;
    hints.push(`Most frequent: ${top.error_type} (${top.count} occurrences)`);
  }
  if (params.status) {
    hints.push(`Note: status filter '${params.status}' requested; raw span search returns all error statuses`);
  }

  // Assemble output
  const header = `# error_tracking_issues response (${detail} mode)\n\n## Error Issues (${service}, last ${params.timeframe}, ${env})\n\n`;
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
