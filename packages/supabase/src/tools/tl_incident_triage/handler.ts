import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { IncidentTriageInput } from "./schema.js";
import type {
  IncidentTriageParams,
  AnalyticsRow,
  LogEntry,
  FunctionStat,
  EdgeFunctionItem,
  EnrichedErrorEntry,
  JoinedFunctionStat,
  RequestCounts,
  SeverityAssessment,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";
import { injectVerdict, renderVerdict, withSkill } from "@hugr-datadog/shared/incident/protocol";
import { buildSupabaseVerdict } from "./verdict.js";
import { buildSkill } from "./skill.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchApiRequestCount(
  ctx: ToolContext<SupabaseProvider>,
  params: { projectRef: string; timestampStart: string; timestampEnd: string },
): Promise<AnalyticsRow[]> {
  const response = await ctx.provider.supabase.get<{ result: AnalyticsRow[] }>(
    `/v1/projects/${params.projectRef}/analytics/endpoints/usage.api-requests-count`,
    { iso_timestamp_start: params.timestampStart, iso_timestamp_end: params.timestampEnd },
  );
  return response.result ?? [];
}

async function fetchLogs(
  ctx: ToolContext<SupabaseProvider>,
  params: { projectRef: string; timestampStart: string; timestampEnd: string },
): Promise<LogEntry[]> {
  try {
    const response = await ctx.provider.supabase.get<{ result: LogEntry[] }>(
      `/v1/projects/${params.projectRef}/analytics/endpoints/logs.all`,
      { iso_timestamp_start: params.timestampStart, iso_timestamp_end: params.timestampEnd },
    );
    return response.result ?? [];
  } catch {
    return [];
  }
}

async function fetchFunctionStats(
  ctx: ToolContext<SupabaseProvider>,
  params: { projectRef: string; timestampStart: string; timestampEnd: string },
): Promise<FunctionStat[]> {
  try {
    const response = await ctx.provider.supabase.get<{ result: FunctionStat[] }>(
      `/v1/projects/${params.projectRef}/analytics/endpoints/functions.combined-stats`,
      { iso_timestamp_start: params.timestampStart, iso_timestamp_end: params.timestampEnd },
    );
    return response.result ?? [];
  } catch {
    return [];
  }
}

async function fetchEdgeFunctions(
  ctx: ToolContext<SupabaseProvider>,
  params: { projectRef: string },
): Promise<EdgeFunctionItem[]> {
  try {
    return await ctx.provider.supabase.get<EdgeFunctionItem[]>(
      `/v1/projects/${params.projectRef}/functions`,
      {},
    );
  } catch {
    return [];
  }
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeRequestCounts(rows: AnalyticsRow[]): RequestCounts {
  if (rows.length === 0) return { totalRequests: 0, errorCount: 0, successCount: 0 };
  return rows.reduce(
    (acc, row) => ({
      totalRequests: acc.totalRequests + row.total_requests,
      errorCount: acc.errorCount + row["4xx_count"] + row["5xx_count"],
      successCount: acc.successCount + row["2xx_count"],
    }),
    { totalRequests: 0, errorCount: 0, successCount: 0 },
  );
}

function filterErrorLogs(result: LogEntry[]): EnrichedErrorEntry[] {
  return result
    .filter(
      (e) =>
        (e.metadata?.[0]?.status_code ?? 0) >= 400 ||
        e.event_message.toLowerCase().includes("error"),
    )
    .map((e) => ({
      id: e.id,
      timestamp: e.timestamp,
      event_message: e.event_message,
      status_code: e.metadata?.[0]?.status_code ?? null,
      method: e.metadata?.[0]?.method ?? null,
      path: e.metadata?.[0]?.path ?? null,
      response_time_ms: e.metadata?.[0]?.response_time_ms ?? null,
      matched_function: null,
    }))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 100);
}

function computeFunctionStats(result: FunctionStat[], slug: string | null): JoinedFunctionStat[] {
  const filtered = slug !== null ? result.filter((s) => s.function_id === slug) : result;
  return filtered.map((s) => {
    const errorRate =
      s.execution_count > 0
        ? parseFloat(((s.error_count / s.execution_count) * 100).toFixed(2))
        : 0;
    const performance_status =
      s.avg_duration_ms > 1000 ||
      (s.execution_count > 0 && (s.error_count / s.execution_count) * 100 > 2)
        ? "DEGRADED"
        : "HEALTHY";
    return {
      function_id: s.function_id,
      execution_count: s.execution_count,
      error_count: s.error_count,
      avg_duration_ms: s.avg_duration_ms,
      p99_duration_ms: s.p99_duration_ms,
      error_rate: errorRate,
      performance_status,
      name: s.function_id,
      status: "UNKNOWN",
      version: null,
      verify_jwt: null,
    };
  });
}

function buildFunctionsMap(functions: EdgeFunctionItem[]): Map<string, EdgeFunctionItem> {
  const map = new Map<string, EdgeFunctionItem>();
  for (const fn of functions) {
    map.set(fn.slug, fn);
  }
  return map;
}

function enrichErrors(
  errors: EnrichedErrorEntry[],
  map: Map<string, EdgeFunctionItem>,
): EnrichedErrorEntry[] {
  return errors.map((entry) => {
    let matched: { slug: string; name: string; status: string } | null = null;
    for (const slug of map.keys()) {
      if (entry.path?.includes(`/functions/v1/${slug}`)) {
        const fn = map.get(slug)!;
        matched = { slug, name: fn.name, status: fn.status };
        break;
      }
    }
    return { ...entry, matched_function: matched };
  });
}

function joinFunctionStats(
  stats: JoinedFunctionStat[],
  map: Map<string, EdgeFunctionItem>,
): JoinedFunctionStat[] {
  return stats
    .map((stat) => {
      const fn = map.get(stat.function_id);
      if (fn) {
        return {
          ...stat,
          name: fn.name,
          status: fn.status,
          version: fn.version,
          verify_jwt: fn.verify_jwt,
        };
      }
      return { ...stat, name: stat.function_id, status: "UNKNOWN", version: null, verify_jwt: null };
    })
    .sort((a, b) => {
      const cmp = b.error_count - a.error_count;
      return cmp !== 0 ? cmp : b.avg_duration_ms - a.avg_duration_ms;
    });
}

function computeSeverity(counts: RequestCounts): SeverityAssessment {
  const globalErrorRate =
    counts.totalRequests > 0
      ? parseFloat(((counts.errorCount / counts.totalRequests) * 100).toFixed(2))
      : 0;
  let globalSeverity: string;
  if (globalErrorRate > 5) globalSeverity = "CRITICAL";
  else if (globalErrorRate > 1) globalSeverity = "HIGH";
  else if (globalErrorRate > 0.1) globalSeverity = "MEDIUM";
  else globalSeverity = "LOW";
  return {
    globalErrorRate,
    globalSeverity,
    totalRequests: counts.totalRequests,
    errorCount: counts.errorCount,
    successCount: counts.successCount,
  };
}

function computeErrorGroups(
  errors: EnrichedErrorEntry[],
): Array<{ status_code: number | null; count: number; pct: number }> {
  const grouped = new Map<string, number>();
  for (const e of errors) {
    const key = String(e.status_code ?? "unknown");
    grouped.set(key, (grouped.get(key) ?? 0) + 1);
  }
  const total = errors.length;
  return [...grouped.entries()]
    .map(([key, count]) => ({
      status_code: key === "unknown" ? null : Number(key),
      count,
      pct: total > 0 ? parseFloat(((count / total) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.count - a.count);
}

// ─── Output helpers ──────────────────────────────────────────────

function buildContextLine(severity: SeverityAssessment, params: IncidentTriageParams): string {
  const { globalSeverity, globalErrorRate, totalRequests, errorCount } = severity;
  const mode = params.mode ?? "api_error";
  const timeWindow = params.time_window_minutes ?? 60;
  return (
    `Project: ${params.project_ref} | Mode: ${mode} | Window: ${timeWindow}min` +
    ` | Severity: ${globalSeverity} | Requests: ${totalRequests}` +
    ` | Errors: ${errorCount} (${globalErrorRate}%)`
  );
}

function buildOverview(severity: SeverityAssessment, degradedCount?: number): string {
  const lines = [
    "## Incident Overview",
    `Severity: ${severity.globalSeverity}`,
    `Global Error Rate: ${severity.globalErrorRate}%`,
    `Total Requests: ${severity.totalRequests}`,
    `Error Count: ${severity.errorCount}`,
    `Success Count: ${severity.successCount}`,
  ];
  if (degradedCount !== undefined) {
    lines.push(`Degraded Functions: ${degradedCount}`);
  }
  return lines.join("\n");
}

function buildErrorGroupTable(groups: Array<{ status_code: number | null; count: number; pct: number }>): string {
  const headers = ["status_code", "count", "pct"];
  const rows: Record<string, string>[] = groups.map((g) => ({
    "status_code": String(g.status_code ?? "unknown"),
    "count": String(g.count),
    "pct": String(g.pct),
  }));
  return `## Error Analysis by Status Code\n${formatCSV(headers, rows)}`;
}

function buildErrorLogTable(errors: EnrichedErrorEntry[]): string {
  const headers = ["timestamp", "status_code", "method", "path", "event_message", "matched_function"];
  const rows: Record<string, string>[] = errors.map((e) => ({
    "timestamp": e.timestamp,
    "status_code": String(e.status_code ?? ""),
    "method": e.method ?? "",
    "path": e.path ?? "",
    "event_message": e.event_message,
    "matched_function": e.matched_function ? e.matched_function.slug : "",
  }));
  return `## Recent Error Logs\n${formatCSV(headers, rows)}`;
}

function buildFunctionPerfTable(functions: JoinedFunctionStat[]): string {
  const headers = [
    "slug", "name", "execution_count", "error_count",
    "error_rate", "avg_duration_ms", "p99_duration_ms", "performance_status",
  ];
  const rows: Record<string, string>[] = functions.map((f) => ({
    "slug": f.function_id,
    "name": f.name,
    "execution_count": String(f.execution_count),
    "error_count": String(f.error_count),
    "error_rate": String(f.error_rate),
    "avg_duration_ms": String(f.avg_duration_ms),
    "p99_duration_ms": String(f.p99_duration_ms),
    "performance_status": f.performance_status,
  }));
  return `## Edge Function Performance\n${formatCSV(headers, rows)}`;
}

function buildFunctionStateTable(functions: EdgeFunctionItem[]): string {
  const headers = ["slug", "name", "status", "version", "verify_jwt"];
  const rows: Record<string, string>[] = functions.map((fn) => ({
    "slug": fn.slug,
    "name": fn.name,
    "status": fn.status,
    "version": String(fn.version),
    "verify_jwt": String(fn.verify_jwt),
  }));
  return `## Edge Function State\n${formatCSV(headers, rows)}`;
}

function buildApiErrorContent(
  severity: SeverityAssessment,
  enrichedErrors: EnrichedErrorEntry[],
  functions: EdgeFunctionItem[],
  params: IncidentTriageParams,
): string {
  const errorGroups = computeErrorGroups(enrichedErrors);
  return [
    buildContextLine(severity, params),
    buildOverview(severity),
    buildErrorGroupTable(errorGroups),
    buildErrorLogTable(enrichedErrors.slice(0, 50)),
    buildFunctionStateTable(functions),
  ].join("\n\n");
}

function buildEdgeFunctionContent(
  severity: SeverityAssessment,
  joinedFunctions: JoinedFunctionStat[],
  functions: EdgeFunctionItem[],
  params: IncidentTriageParams,
  maxResults: number,
): string {
  const degradedCount = joinedFunctions.filter((f) => f.performance_status === "DEGRADED").length;
  return [
    buildContextLine(severity, params),
    buildOverview(severity, degradedCount),
    buildFunctionPerfTable(joinedFunctions.slice(0, maxResults)),
    buildFunctionStateTable(functions),
  ].join("\n\n");
}

function buildHints(
  severity: SeverityAssessment,
  mode: string,
  joinedFunctions: JoinedFunctionStat[],
  timeWindow: number,
): string[] {
  const hints: string[] = [
    "Analytics data requires client-side correlation — no server-side filtering is available on Supabase analytics endpoints.",
    "EdgeFunction status values: ACTIVE, THROTTLED, INACTIVE, UNKNOWN.",
    "api_error mode investigates API error spikes via request counts and logs correlated with edge function paths under /functions/v1/{slug}.",
    "edge_function mode investigates performance degradation via function combined stats (execution_count, error_count, avg/p99 latency in ms).",
    "Degradation threshold: functions with avg_duration_ms > 1000 OR error_rate > 2% are classified DEGRADED.",
  ];

  if (severity.globalSeverity === "CRITICAL") {
    hints.push(
      `CRITICAL: Global API error rate is ${severity.globalErrorRate}% — exceeds 5% threshold, escalate immediately`,
    );
  } else if (severity.globalSeverity === "HIGH") {
    hints.push(
      `HIGH severity: Global API error rate is ${severity.globalErrorRate}% — review error logs and check for recent deployments`,
    );
  }

  if (mode === "edge_function") {
    const degradedCount = joinedFunctions.filter((f) => f.performance_status === "DEGRADED").length;
    if (degradedCount > 0) {
      hints.push(
        `${degradedCount} edge function(s) in DEGRADED state — check for recent deployments or upstream dependency failures`,
      );
    } else if (severity.totalRequests > 0) {
      hints.push(
        "All edge functions healthy — consider checking database connection pool or external service dependencies for error source",
      );
    }
  }

  if (severity.totalRequests === 0) {
    hints.push(
      `No traffic detected in the ${timeWindow}-minute window — verify time_window_minutes and project_ref are correct`,
    );
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const incidentTriageHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentTriageParams;
  const mode = params.mode ?? "api_error";
  const timeWindow = params.time_window_minutes ?? 60;
  const functionSlug = params.function_slug ?? null;

  const now = ctx.clock?.now() ?? Date.now();
  const timestampStart = new Date(now - timeWindow * 60000).toISOString();
  const timestampEnd = new Date(now).toISOString();
  const timeArgs = { projectRef: params.project_ref, timestampStart, timestampEnd };

  // Step 1: Fetch c1 (CRITICAL) and c4 (ENRICHMENT) in parallel
  const [c1Result, c4Result] = await Promise.allSettled([
    fetchApiRequestCount(ctx, timeArgs),
    fetchEdgeFunctions(ctx, { projectRef: params.project_ref }),
  ]);

  if (c1Result.status === "rejected") throw c1Result.reason as Error;

  const requestRows = c1Result.value;
  const functions = c4Result.status === "fulfilled" ? c4Result.value : [];

  // Step 2: Transform
  const counts = computeRequestCounts(requestRows);
  const functionsMap = buildFunctionsMap(functions);
  const severity = computeSeverity(counts);

  let enrichedErrors: EnrichedErrorEntry[] = [];
  let joinedFunctions: JoinedFunctionStat[] = [];

  if (mode !== "edge_function") {
    // api_error mode: fetch c2, filter and enrich error logs
    const rawLogs = await fetchLogs(ctx, timeArgs);
    const filtered = filterErrorLogs(rawLogs);
    enrichedErrors = enrichErrors(filtered, functionsMap);
  } else {
    // edge_function mode: fetch c3, compute stats and join with functions
    const rawStats = await fetchFunctionStats(ctx, timeArgs);
    const stats = computeFunctionStats(rawStats, functionSlug);
    joinedFunctions = joinFunctionStats(stats, functionsMap);
  }

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const content =
    mode !== "edge_function"
      ? buildApiErrorContent(severity, enrichedErrors, functions, params)
      : buildEdgeFunctionContent(severity, joinedFunctions, functions, params, maxResults);

  const totalItems = mode !== "edge_function" ? enrichedErrors.length : joinedFunctions.length;
  const shownItems = mode !== "edge_function"
    ? Math.min(enrichedErrors.length, 50)
    : Math.min(joinedFunctions.length, maxResults);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 4: Hints
  const hints = buildHints(severity, mode, joinedFunctions, timeWindow);

  // Step 5: Incident protocol — onset, concentration, cross-system join, memory, impact, skill
  const v = await buildSupabaseVerdict(ctx, {
    projectRef: params.project_ref, mode, rows: requestRows, errors: enrichedErrors, functions: joinedFunctions,
    since: now - timeWindow * 60000, until: now, config: params.correlate,
  });
  return withSkill(
    { content: injectVerdict(trimmed, renderVerdict(v.verdict)), hints: [v.verdict.decision, ...hints], pagination },
    buildSkill(v),
  );
};

void IncidentTriageInput;
