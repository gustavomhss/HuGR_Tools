import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { LogErrorInvestigationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError, validateRequiredString } from "../../formatter/errors.js";
import { FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";

// Common error patterns to classify
const ERROR_CLASSIFIERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /timeout/i, label: "Timeout" },
  { pattern: /out\s*of\s*memory|OOM|MemoryError/i, label: "OutOfMemory" },
  { pattern: /connection\s*(refused|reset|timed?\s*out)/i, label: "ConnectionError" },
  { pattern: /permission|access\s*denied|forbidden|unauthorized/i, label: "PermissionDenied" },
  { pattern: /not\s*found|404|NoSuchKey/i, label: "NotFound" },
  { pattern: /throttl|rate\s*limit|429/i, label: "RateLimit" },
  { pattern: /syntax\s*error|parse\s*error|JSON/i, label: "ParseError" },
  { pattern: /null\s*pointer|undefined|TypeError/i, label: "NullReference" },
  { pattern: /import\s*error|module\s*not\s*found/i, label: "ImportError" },
  { pattern: /disk\s*full|no\s*space/i, label: "DiskFull" },
];

function classifyError(message: string): string {
  for (const c of ERROR_CLASSIFIERS) {
    if (c.pattern.test(message)) return c.label;
  }
  return "Other";
}

export const logErrorInvestigationHandler = async (rawParams: LogErrorInvestigationParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "log_group_name", "Log group name");

  const params = rawParams;
  const hours = params.hours ?? 1;
  const limit = params.limit ?? 200;
  const errorPattern = params.error_pattern ?? "ERROR";

  const endTime = Date.now();
  const startTime = endTime - hours * 60 * 60 * 1000;

  const response = await ctx.provider.logs.send(new FilterLogEventsCommand({
    logGroupName: params.log_group_name,
    filterPattern: errorPattern,
    startTime,
    endTime,
    limit,
  }));

  const events = response.events ?? [];

  if (events.length === 0) {
    throw noDataError(`errors matching '${errorPattern}'`, `${params.log_group_name} (last ${hours}h)`);
  }

  // Classify and group errors
  const patternGroups: Record<string, {
    count: number;
    firstSeen: number;
    lastSeen: number;
    sampleMessage: string;
    streams: Set<string>;
  }> = {};

  const affectedStreams = new Set<string>();

  for (const event of events) {
    const msg = event.message ?? "";
    const ts = event.timestamp ?? 0;
    const stream = event.logStreamName ?? "unknown";
    const label = classifyError(msg);
    affectedStreams.add(stream);

    if (!patternGroups[label]) {
      patternGroups[label] = {
        count: 0,
        firstSeen: ts,
        lastSeen: ts,
        sampleMessage: msg.slice(0, 200),
        streams: new Set(),
      };
    }
    const group = patternGroups[label]!;
    group.count++;
    group.streams.add(stream);
    if (ts < group.firstSeen) group.firstSeen = ts;
    if (ts > group.lastSeen) group.lastSeen = ts;
  }

  // Sort by count descending
  const sorted = Object.entries(patternGroups).sort((a, b) => b[1].count - a[1].count);

  const sections: string[] = [];
  sections.push(`## Error Investigation — ${sanitizeForOutput(params.log_group_name)}`);
  sections.push(`Pattern: '${sanitizeForOutput(errorPattern)}' | Events: ${events.length} | Range: ${hours}h`);
  sections.push(`Unique patterns: ${sorted.length} | Affected streams: ${affectedStreams.size}`);
  sections.push("");

  // Pattern table
  sections.push("## Error Patterns");
  const headers = ["Pattern", "Count", "Streams", "FirstSeen", "LastSeen"];
  const rows = sorted.map(([label, group]) => ({
    Pattern: label,
    Count: `${group.count}`,
    Streams: `${group.streams.size}`,
    FirstSeen: new Date(group.firstSeen).toISOString().slice(0, 19),
    LastSeen: new Date(group.lastSeen).toISOString().slice(0, 19),
  }));

  sections.push(formatCSV(headers, rows));
  sections.push("");

  // Top 3 sample messages
  sections.push("## Sample Messages");
  for (const [label, group] of sorted.slice(0, 3)) {
    sections.push(`[${label}] ${sanitizeForOutput(group.sampleMessage).slice(0, 120)}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, events.length, rows.length, 0);

  const topPattern = sorted[0]?.[0] ?? "unknown";
  const hints: string[] = [
    `Most common error type: ${topPattern} (${sorted[0]?.[1].count ?? 0} occurrences)`,
    "Use tl_filter_log_events with a specific pattern to drill deeper",
    "Use tl_get_query_results for CloudWatch Insights aggregation queries",
    "Use tl_alarm_triage to check if any alarms are already monitoring this",
  ];

  return { content: trimmed, hints, pagination };
};
