// SS-022: Tool 08 — incident_timeline (PRO tier)
// 5 APIs in parallel (Events, Monitors, Metrics, Logs, Incidents)
// Chronological timeline with relative timestamps, YAML output, factual hints only

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { IncidentTimelineParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { TimestampedEvent } from "@hugr-datadog/shared";

// Duration string → milliseconds
const DURATION_MS: Record<string, number> = {
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "2h": 2 * 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "8h": 8 * 60 * 60_000,
};

// Timeline event types
type TimelineType =
  | "deploy"
  | "monitor_alert"
  | "metric_shift"
  | "log_spike"
  | "incident_update";

interface TimelineEntry {
  relative: string;
  time: string;
  type: TimelineType;
  description: string;
  timestamp: number; // internal, not in output
}

type DataSource = "events" | "monitors" | "metrics" | "logs" | "incidents";

export const incidentTimelineHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentTimelineParams;
  const now = Date.now();
  const durationMs = DURATION_MS[params.duration] ?? 2 * 60 * 60_000;
  const service = params.service;
  const env = params.environment ?? "production";

  // Determine time window for API queries.
  // If start_time is provided, use it. Otherwise, we query a wider window
  // and auto-detect start from the first anomalous signal.
  let queryFrom: number;
  let queryTo: number;
  let explicitStart: number | null = null;

  if (params.start_time) {
    explicitStart = new Date(params.start_time).getTime();
    queryFrom = explicitStart;
    queryTo = explicitStart + durationMs;
  } else {
    // Query a lookback window to find the first anomalous signal
    queryFrom = now - durationMs;
    queryTo = now;
  }

  // Step 1: 5 APIs in parallel with Promise.allSettled
  const [eventsResult, monitorsResult, metricsResult, logsResult, incidentsResult] =
    await Promise.allSettled([
      fetchDeployEvents(ctx, service, env, queryFrom, queryTo),
      fetchMonitorTransitions(ctx, service, queryFrom, queryTo),
      fetchMetricShifts(ctx, service, env, queryFrom, queryTo),
      fetchLogSpikes(ctx, service, env, queryFrom, queryTo),
      fetchIncidentUpdates(ctx, service, queryFrom, queryTo),
    ]);

  // Extract results, degrade gracefully
  const deployEvents = eventsResult.status === "fulfilled" ? eventsResult.value : [];
  const monitorEvents = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const metricEvents = metricsResult.status === "fulfilled" ? metricsResult.value : [];
  const logEvents = logsResult.status === "fulfilled" ? logsResult.value : [];
  const incidentEvents = incidentsResult.status === "fulfilled" ? incidentsResult.value : [];

  // Track data completeness
  const completeness: Record<DataSource, string> = {
    events: eventsResult.status === "fulfilled" ? "ok" : "unavailable",
    monitors: monitorsResult.status === "fulfilled" ? "ok" : "unavailable",
    metrics: metricsResult.status === "fulfilled" ? "ok" : "unavailable",
    logs: logsResult.status === "fulfilled" ? "ok" : "unavailable",
    incidents: incidentsResult.status === "fulfilled" ? "ok" : "unavailable",
  };

  // Merge all events into a single list
  const allEvents: TimelineEntry[] = [
    ...deployEvents,
    ...monitorEvents,
    ...metricEvents,
    ...logEvents,
    ...incidentEvents,
  ];

  // Sort chronologically
  allEvents.sort((a, b) => a.timestamp - b.timestamp);

  // No data at all
  if (allEvents.length === 0) {
    throw noDataError(service, params.duration);
  }

  // Step 2: Determine T+0
  // If start_time was provided, use it.
  // Otherwise, auto-detect from the first monitor alert or anomaly signal.
  let t0: number;
  if (explicitStart !== null) {
    t0 = explicitStart;
  } else {
    // Priority: first monitor_alert, then first metric_shift, then first event overall
    const firstAlert = allEvents.find((e) => e.type === "monitor_alert");
    const firstShift = allEvents.find((e) => e.type === "metric_shift");
    t0 = firstAlert?.timestamp ?? firstShift?.timestamp ?? allEvents[0]!.timestamp;
  }

  // Filter events within the duration window from T+0
  const windowEnd = t0 + durationMs;
  const timelineEvents = allEvents.filter(
    (e) => e.timestamp >= t0 && e.timestamp <= windowEnd,
  );

  if (timelineEvents.length === 0) {
    throw noDataError(service, params.duration);
  }

  // Step 3: Build timeline entries with relative timestamps
  const timeline = timelineEvents.map((entry) => {
    const deltaMs = entry.timestamp - t0;
    return {
      relative: formatRelativeTime(deltaMs),
      time: formatAbsoluteTime(entry.timestamp),
      type: entry.type,
      description: entry.description,
    };
  });

  // Step 4: Build YAML output
  const yamlData = {
    service,
    environment: env,
    incident_start: new Date(t0).toISOString(),
    duration: params.duration,
    timeline,
    data_completeness: completeness,
  };

  const yamlContent = formatYAML(yamlData);

  // Build hints (factual only — INV-S008)
  const hints: string[] = [];

  const deployCount = deployEvents.length;
  if (deployCount > 0) {
    hints.push(`${deployCount} deploy(s) detected in timeline window`);
  }

  const alertCount = monitorEvents.length;
  if (alertCount > 0) {
    hints.push(`${alertCount} monitor transition(s) detected`);
  }

  const shiftCount = metricEvents.length;
  if (shiftCount > 0) {
    hints.push(`${shiftCount} metric shift(s) detected`);
  }

  const spikeCount = logEvents.length;
  if (spikeCount > 0) {
    hints.push(`${spikeCount} error log spike(s) detected`);
  }

  const incidentCount = incidentEvents.length;
  if (incidentCount > 0) {
    hints.push(`${incidentCount} incident update(s) in window`);
  }

  if (!params.start_time) {
    hints.push(`Auto-detected incident start: ${new Date(t0).toISOString()}`);
  }

  // Degradation hints
  const degradedSources = Object.entries(completeness)
    .filter(([, status]) => status === "unavailable")
    .map(([source]) => source);
  for (const source of degradedSources) {
    hints.push(`Partial data: ${source} API unavailable`);
  }

  // Assemble output
  const fullContent = `# incident_timeline response\n\n${yamlContent}`;

  // Token budget enforcement
  const budget = getTokenBudget("detailed", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    timelineEvents.length,
    timelineEvents.length,
    0,
  );

  return { content, hints, pagination };
};

// --- Data fetchers ---

async function fetchDeployEvents(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<TimelineEntry[]> {
  const filter = `service:${service} env:${env} (type:deployment OR type:config_change)`;
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      date_happened?: number;
      title?: string;
      text?: string;
      tags?: string[];
    }>;
  };

  return (raw.events ?? []).map((e) => {
    const ts = e.date_happened ? e.date_happened * 1000 : Date.now();
    return {
      timestamp: ts,
      type: "deploy" as TimelineType,
      description: e.text ?? e.title ?? "deployment",
      relative: "",
      time: "",
    };
  });
}

async function fetchMonitorTransitions(
  ctx: ToolContext<DatadogClient>,
  service: string,
  from: number,
  to: number,
): Promise<TimelineEntry[]> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
  }>;

  return (Array.isArray(raw) ? raw : [])
    .filter((m) => {
      const modified = m.modified ? new Date(m.modified).getTime() : 0;
      return modified >= from && modified <= to;
    })
    .map((m) => ({
      timestamp: m.modified ? new Date(m.modified).getTime() : Date.now(),
      type: "monitor_alert" as TimelineType,
      description: `${m.name ?? "monitor"} \u2192 ${m.overall_state ?? "unknown"}`,
      relative: "",
      time: "",
    }));
}

async function fetchMetricShifts(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<TimelineEntry[]> {
  const entries: TimelineEntry[] = [];
  const midpoint = from + (to - from) / 2;

  // Error rate shift detection
  try {
    const query = `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`;
    const [before, after] = await Promise.all([
      ctx.provider.queryMetrics(query, from, midpoint),
      ctx.provider.queryMetrics(query, midpoint, to),
    ]);

    const beforeVal = extractMetricAvg(before);
    const afterVal = extractMetricAvg(after);

    if (beforeVal !== null && afterVal !== null && beforeVal > 0) {
      const changePct = ((afterVal - beforeVal) / beforeVal) * 100;
      if (Math.abs(changePct) > 10) {
        entries.push({
          timestamp: midpoint,
          type: "metric_shift",
          description: `error_rate ${changePct > 0 ? "+" : ""}${changePct.toFixed(0)}% (${formatRate(beforeVal)} -> ${formatRate(afterVal)})`,
          relative: "",
          time: "",
        });
      }
    }
  } catch {
    // Continue without error rate data
  }

  // Latency shift detection
  try {
    const query = `avg:trace.http.request.duration{service:${service},env:${env}}`;
    const [before, after] = await Promise.all([
      ctx.provider.queryMetrics(query, from, midpoint),
      ctx.provider.queryMetrics(query, midpoint, to),
    ]);

    const beforeVal = extractMetricAvg(before);
    const afterVal = extractMetricAvg(after);

    if (beforeVal !== null && afterVal !== null && beforeVal > 0) {
      const changePct = ((afterVal - beforeVal) / beforeVal) * 100;
      if (Math.abs(changePct) > 20) {
        entries.push({
          timestamp: midpoint,
          type: "metric_shift",
          description: `p99_latency ${changePct > 0 ? "+" : ""}${changePct.toFixed(0)}% (${formatMs(beforeVal)} -> ${formatMs(afterVal)})`,
          relative: "",
          time: "",
        });
      }
    }
  } catch {
    // Continue without latency data
  }

  return entries;
}

async function fetchLogSpikes(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<TimelineEntry[]> {
  const filter = `service:${service} env:${env} status:error`;
  const raw = (await ctx.provider.searchLogs(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        message?: string;
        timestamp?: string;
      };
    }>;
  };

  const logs = (raw.data ?? []).map((l) => ({
    message: l.attributes?.message ?? "error",
    timestamp: l.attributes?.timestamp
      ? new Date(l.attributes.timestamp).getTime()
      : Date.now(),
  }));

  if (logs.length === 0) return [];

  // Detect spikes: group logs into 1-minute buckets and find bursts
  const bucketMs = 60_000;
  const buckets = new Map<number, number>();
  for (const log of logs) {
    const bucket = Math.floor(log.timestamp / bucketMs) * bucketMs;
    buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }

  // Calculate average per bucket
  const counts = [...buckets.values()];
  const avg = counts.reduce((sum, c) => sum + c, 0) / (counts.length || 1);

  // Spike = bucket with > 2x average (and at least 3 logs)
  const spikeEntries: TimelineEntry[] = [];
  for (const [bucketTs, count] of buckets) {
    if (count > avg * 2 && count >= 3) {
      spikeEntries.push({
        timestamp: bucketTs,
        type: "log_spike",
        description: `${count} error logs in 1min (avg: ${avg.toFixed(1)}/min)`,
        relative: "",
        time: "",
      });
    }
  }

  // If no spikes detected but there are error logs, report a single summary entry
  if (spikeEntries.length === 0 && logs.length > 0) {
    spikeEntries.push({
      timestamp: logs[0]!.timestamp,
      type: "log_spike",
      description: `${logs.length} error log(s) in window`,
      relative: "",
      time: "",
    });
  }

  return spikeEntries;
}

async function fetchIncidentUpdates(
  ctx: ToolContext<DatadogClient>,
  service: string,
  from: number,
  to: number,
): Promise<TimelineEntry[]> {
  const raw = (await ctx.provider.getIncidents(`service:${service}`)) as {
    data?: Array<{
      attributes?: {
        title?: string;
        created?: string;
        modified?: string;
        status?: string;
        fields?: {
          severity?: { value?: string };
        };
      };
    }>;
  };

  return (raw.data ?? [])
    .filter((inc) => {
      const modified = inc.attributes?.modified
        ? new Date(inc.attributes.modified).getTime()
        : 0;
      const created = inc.attributes?.created
        ? new Date(inc.attributes.created).getTime()
        : 0;
      const ts = modified || created;
      return ts >= from && ts <= to;
    })
    .map((inc) => {
      const attrs = inc.attributes ?? {};
      const ts = attrs.modified
        ? new Date(attrs.modified).getTime()
        : attrs.created
          ? new Date(attrs.created).getTime()
          : Date.now();
      const severity = attrs.fields?.severity?.value ?? "";
      const severityLabel = severity ? ` (${severity})` : "";
      return {
        timestamp: ts,
        type: "incident_update" as TimelineType,
        description: `${attrs.title ?? "incident"}${severityLabel}: ${attrs.status ?? "unknown"}`,
        relative: "",
        time: "",
      };
    });
}

// --- Helpers ---

function formatRelativeTime(deltaMs: number): string {
  if (deltaMs <= 0) return "T+0";

  const totalMinutes = Math.round(deltaMs / 60_000);
  if (totalMinutes < 60) {
    return `T+${totalMinutes}min`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return `T+${hours}h`;
  }
  return `T+${hours}h${minutes}min`;
}

function formatAbsoluteTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCHours().toString().padStart(2, "0")}:${d.getUTCMinutes().toString().padStart(2, "0")}`;
}

function extractMetricAvg(raw: unknown): number | null {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  return sum / points.length;
}

function formatRate(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function formatMs(val: number): string {
  if (val < 1) return `${(val * 1000).toFixed(0)}ms`;
  return `${val.toFixed(0)}ms`;
}
