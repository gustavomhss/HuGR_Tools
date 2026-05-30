// SS-035: Tool 13 — suggest_monitors (PRO tier)
// 2 APIs parallel (Service Catalog, Monitors), coverage gap analysis, read-only

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SuggestMonitorsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

const EXPECTED_CATEGORIES = ["latency_p99", "latency_p50", "error_rate", "throughput"] as const;
type MetricCategory = typeof EXPECTED_CATEGORIES[number];

const CATEGORY_PATTERNS: Record<MetricCategory, RegExp> = {
  latency_p99: /latency.*p99|p99.*latency|duration.*p99|p99.*duration|percentile.*99/i,
  latency_p50: /latency.*p50|p50.*latency|duration.*p50|p50.*duration|percentile.*50|median.*latency/i,
  error_rate: /error[_\s-]?rate|error[_\s-]?count|error[_\s-]?ratio|5xx|4xx|errors/i,
  throughput: /throughput|request[_\s-]?rate|hits|rpm|rps|requests.*per|traffic/i,
};

const CATEGORY_METRIC_NAMES: Record<MetricCategory, string> = {
  latency_p99: "trace.http.request.duration.p99",
  latency_p50: "trace.http.request.duration.p50",
  error_rate: "trace.http.request.errors.rate",
  throughput: "trace.http.request.hits.rate",
};

interface GapRow {
  service: string;
  category: string;
  metric: string;
  monitored: string;
  gap: string;
}

interface ServiceGapSummary {
  service: string;
  gapCount: number;
  rows: GapRow[];
}

export const suggestMonitorsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SuggestMonitorsParams;
  const detail = "concise" as DetailLevel;
  const env = params.environment ?? "production";

  // 2 APIs in parallel via Promise.allSettled
  const [catalogResult, monitorsResult] = await Promise.allSettled([
    fetchServiceCatalog(ctx),
    fetchMonitors(ctx, params.service),
  ]);

  const services = catalogResult.status === "fulfilled" ? catalogResult.value : [];
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];

  // Filter to specific service if provided
  const targetServices = params.service
    ? services.filter((s) => s.toLowerCase() === params.service!.toLowerCase())
    : services;

  // If service was specified but not found in catalog, still analyze monitors
  const effectiveServices = params.service && targetServices.length === 0
    ? [params.service]
    : targetServices;

  if (effectiveServices.length === 0) {
    const content =
      `# suggest_monitors response\n\n` +
      `No services found in Service Catalog.\n\n` +
      `## Hints\n- No services found. Verify Datadog Service Catalog is configured.`;
    return { content, hints: ["No services found in Service Catalog"], pagination: undefined };
  }

  // Analyze coverage per service
  const summaries: ServiceGapSummary[] = [];

  for (const service of effectiveServices) {
    const rows: GapRow[] = [];
    const serviceMonitors = filterMonitorsForService(monitors, service);

    for (const category of EXPECTED_CATEGORIES) {
      const isMonitored = isMetricMonitored(serviceMonitors, category, service);
      rows.push({
        service,
        category,
        metric: CATEGORY_METRIC_NAMES[category],
        monitored: isMonitored ? "yes" : "no",
        gap: isMonitored ? "" : "UNMONITORED",
      });
    }

    const gapCount = rows.filter((r) => r.gap === "UNMONITORED").length;
    summaries.push({ service, gapCount, rows });
  }

  // Sort by gap count descending (worst coverage first)
  summaries.sort((a, b) => b.gapCount - a.gapCount);

  // If no service specified, return top 20 by gap count
  const maxServices = params.service ? summaries.length : 20;
  const shownSummaries = summaries.slice(0, maxServices);

  // Flatten rows for CSV
  const allRows: GapRow[] = [];
  for (const summary of shownSummaries) {
    for (const row of summary.rows) {
      allRows.push(row);
    }
  }

  const maxResults = getMaxResults(detail);
  const shownRows = allRows.slice(0, maxResults);

  // Build output
  const scope = params.service ?? "all services";
  const totalGaps = summaries.reduce((sum, s) => sum + s.gapCount, 0);
  const totalExpected = summaries.length * EXPECTED_CATEGORIES.length;
  const monitoredCount = totalExpected - totalGaps;
  const coveragePct = totalExpected > 0
    ? ((monitoredCount / totalExpected) * 100).toFixed(1)
    : "0.0";

  let content = `# suggest_monitors response\n\n`;
  content += `## Monitor Coverage (${scope}, ${env})\n\n`;
  content += `coverage: ${coveragePct}% (${monitoredCount}/${totalExpected} expected metrics monitored)\n`;
  content += `services_scanned: ${summaries.length}\n`;
  content += `total_gaps: ${totalGaps}\n\n`;

  // CSV table
  const headers = ["service", "category", "metric", "monitored", "gap"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);
  content += csv;

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${coveragePct}% monitoring coverage across ${summaries.length} service(s)`);
  hints.push(`${totalGaps} unmonitored metric(s) detected out of ${totalExpected} expected`);

  // Top services by gap count
  const worstServices = shownSummaries.filter((s) => s.gapCount > 0).slice(0, 3);
  for (const svc of worstServices) {
    const svcTotal = EXPECTED_CATEGORIES.length;
    const svcMonitored = svcTotal - svc.gapCount;
    const svcPct = ((svcMonitored / svcTotal) * 100).toFixed(0);
    hints.push(`${svc.service}: ${svcPct}% coverage (${svc.gapCount} gap(s))`);
  }

  // Degraded API warnings
  if (catalogResult.status === "rejected") hints.push("Partial data: Service Catalog API unavailable");
  if (monitorsResult.status === "rejected") hints.push("Partial data: Monitors API unavailable");

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, allRows.length, shownRows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Data fetchers ---

async function fetchServiceCatalog(ctx: ToolContext<DatadogClient>): Promise<string[]> {
  const raw = await ctx.provider.getServiceCatalog() as {
    data?: Array<{
      attributes?: {
        schema?: {
          "dd-service"?: string;
          team?: string;
        };
      };
    }>;
  };

  return (raw.data ?? [])
    .map((s) => s.attributes?.schema?.["dd-service"] ?? "")
    .filter((name) => name.length > 0);
}

async function fetchMonitors(
  ctx: ToolContext<DatadogClient>,
  service?: string,
): Promise<MonitorEntry[]> {
  const tag = service ? `service:${service}` : undefined;
  const raw = await ctx.provider.getMonitors(tag) as Array<{
    name?: string;
    query?: string;
    overall_state?: string;
    tags?: string[];
  }>;

  return (Array.isArray(raw) ? raw : []).map((m) => ({
    name: (m.name ?? "").toLowerCase(),
    query: (m.query ?? "").toLowerCase(),
    overall_state: m.overall_state ?? "unknown",
    tags: (m.tags ?? []).map((t) => t.toLowerCase()),
  }));
}

interface MonitorEntry {
  name: string;
  query: string;
  overall_state: string;
  tags: string[];
}

// --- Analysis helpers ---

function filterMonitorsForService(monitors: MonitorEntry[], service: string): MonitorEntry[] {
  const svcLower = service.toLowerCase();
  return monitors.filter((m) => {
    // Check tags for service:<name>
    if (m.tags.some((t) => t === `service:${svcLower}`)) return true;
    // Check name or query for service reference
    if (m.name.includes(svcLower)) return true;
    if (m.query.includes(svcLower)) return true;
    return false;
  });
}

function isMetricMonitored(
  monitors: MonitorEntry[],
  category: MetricCategory,
  _service: string,
): boolean {
  const pattern = CATEGORY_PATTERNS[category];
  return monitors.some((m) => {
    return pattern.test(m.name) || pattern.test(m.query);
  });
}
