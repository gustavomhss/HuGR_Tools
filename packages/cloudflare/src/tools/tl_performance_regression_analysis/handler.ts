import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PerformanceRegressionAnalysisParams,
  ZoneResponse,
  RumSiteListResponse,
  RumSiteResponse,
  SpeedTestsResponse,
  SpeedTrendResponse,
  ZoneInfo,
  SiteConfig,
  MetricsDelta,
  MetricStat,
  SpeedTest,
  TrendDataPoint,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<ZoneResponse> {
  return await ctx.provider.get<ZoneResponse["result"]>(`/zones/${zoneId}`, {}) as unknown as ZoneResponse;
}

async function fetchRumSiteList(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<RumSiteListResponse> {
  return await ctx.provider.get<RumSiteListResponse["result"]>(
    `/accounts/${accountId}/rum/site_info/list`,
    {},
  ) as unknown as RumSiteListResponse;
}

async function fetchRumSiteDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  siteId: string,
): Promise<RumSiteResponse> {
  return await ctx.provider.get<RumSiteResponse["result"]>(
    `/accounts/${accountId}/rum/site_info/${siteId}`,
    {},
  ) as unknown as RumSiteResponse;
}

async function fetchSpeedTests(
  ctx: ToolContext<CloudflareClient>,
  params: PerformanceRegressionAnalysisParams,
): Promise<SpeedTestsResponse> {
  const encodedUrl = encodeURIComponent(params.page_url);
  const queryParams: Record<string, string> = {};
  if (params.region) queryParams.region = params.region;
  return await ctx.provider.get<SpeedTestsResponse["result"]>(
    `/zones/${params.zone_id}/speed_api/pages/${encodedUrl}/tests`,
    queryParams,
  ) as unknown as SpeedTestsResponse;
}

async function fetchSpeedTrend(
  ctx: ToolContext<CloudflareClient>,
  params: PerformanceRegressionAnalysisParams,
): Promise<SpeedTrendResponse> {
  const encodedUrl = encodeURIComponent(params.page_url);
  const queryParams: Record<string, string> = {};
  if (params.region) queryParams.region = params.region;
  return await ctx.provider.get<SpeedTrendResponse["result"]>(
    `/zones/${params.zone_id}/speed_api/pages/${encodedUrl}/trend`,
    queryParams,
  ) as unknown as SpeedTrendResponse;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeAvg(tests: SpeedTest[], key: "lcp" | "ttfb" | "cls" | "performance_score"): number | null {
  const values = tests
    .map((t) => t.metrics[key]?.value)
    .filter((v): v is number => v != null);
  if (values.length === 0) return null;
  return parseFloat((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));
}

function computeMetricStat(
  before: SpeedTest[],
  after: SpeedTest[],
  key: "lcp" | "ttfb" | "cls" | "performance_score",
  unit: string,
): MetricStat {
  const before_avg = computeAvg(before, key);
  const after_avg = computeAvg(after, key);
  const delta = before_avg != null && after_avg != null
    ? parseFloat((after_avg - before_avg).toFixed(2))
    : null;
  const delta_pct = delta != null && before_avg != null && before_avg !== 0
    ? parseFloat(((delta / before_avg) * 100).toFixed(2))
    : null;
  return { before_avg, after_avg, delta, delta_pct, unit };
}

function deriveMetricStatus(stat: MetricStat): string {
  if (stat.delta_pct == null) return "N/A";
  if (stat.delta_pct > 20) return "DEGRADED";
  if (stat.delta_pct > 5) return "WORSE";
  if (stat.delta_pct < -5) return "IMPROVED";
  return "STABLE";
}

function segmentTests(tests: SpeedTest[], regressionStartTime: string | null): { before: SpeedTest[]; after: SpeedTest[] } {
  if (regressionStartTime != null) {
    const cutoff = new Date(regressionStartTime).getTime();
    return {
      before: tests.filter((t) => new Date(t.created_on).getTime() < cutoff),
      after: tests.filter((t) => new Date(t.created_on).getTime() >= cutoff),
    };
  }
  const mid = Math.floor(tests.length / 2);
  return { before: tests.slice(0, mid), after: tests.slice(mid) };
}

function computeMetricsDelta(before: SpeedTest[], after: SpeedTest[]): MetricsDelta {
  return {
    lcp: computeMetricStat(before, after, "lcp", "ms"),
    ttfb: computeMetricStat(before, after, "ttfb", "ms"),
    cls: computeMetricStat(before, after, "cls", ""),
    performance_score: computeMetricStat(before, after, "performance_score", ""),
    test_counts: { before: before.length, after: after.length },
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatStatCell(val: number | null, unit: string): string {
  if (val == null) return "N/A";
  return unit ? `${val} ${unit}` : String(val);
}

function buildMetricsComparisonRows(delta: MetricsDelta): Record<string, string>[] {
  const metrics: Array<{ label: string; key: keyof Omit<MetricsDelta, "test_counts"> }> = [
    { label: "LCP", key: "lcp" },
    { label: "TTFB", key: "ttfb" },
    { label: "CLS", key: "cls" },
    { label: "Performance Score", key: "performance_score" },
  ];
  return metrics.map(({ label, key }) => {
    const stat = delta[key];
    return {
      "Metric": label,
      "Before Avg": formatStatCell(stat.before_avg, stat.unit),
      "After Avg": formatStatCell(stat.after_avg, stat.unit),
      "Delta": formatStatCell(stat.delta, stat.unit),
      "Delta %": stat.delta_pct != null ? `${stat.delta_pct}%` : "N/A",
      "Status": deriveMetricStatus(stat),
    };
  });
}

function buildTrendRows(trendPoints: TrendDataPoint[]): Record<string, string>[] {
  return trendPoints.map((p) => ({
    "Timestamp": p.timestamp,
    "LCP (ms)": p.lcp?.value != null ? String(p.lcp.value) : "N/A",
    "TTFB (ms)": p.ttfb?.value != null ? String(p.ttfb.value) : "N/A",
    "CLS": p.cls?.value != null ? String(p.cls.value) : "N/A",
    "Score": p.performance_score?.value != null ? String(p.performance_score.value) : "N/A",
  }));
}

// ─── Handler ─────────────────────────────────────────────────────

export const performanceRegressionAnalysisHandler = async (
  rawParams: PerformanceRegressionAnalysisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PerformanceRegressionAnalysisParams;

  // ── Step 1: Fetch c1, c4, c5 in parallel ───────────────────
  const [zoneResult, testsResult, trendResult] = await Promise.allSettled([
    fetchZone(ctx, params.zone_id),
    fetchSpeedTests(ctx, params),
    fetchSpeedTrend(ctx, params),
  ]);

  if (zoneResult.status === "rejected") throw zoneResult.reason;
  if (testsResult.status === "rejected") throw testsResult.reason;

  const zoneResp = zoneResult.value;
  const testsResp = testsResult.value;

  const degraded: string[] = [];
  const trendData: TrendDataPoint[] =
    trendResult.status === "fulfilled"
      ? (trendResult.value.result?.data ?? [])
      : [];
  if (trendResult.status === "rejected") degraded.push("SpeedTrend");

  // ── Step 2: Sequential fetches that depend on c1 ───────────
  const accountId = zoneResp.result.account.id;
  const rumListResp = await fetchRumSiteList(ctx, accountId);
  const sites = rumListResp.result ?? [];

  const hostname = new URL(params.page_url).hostname;
  const matchingSite = sites.find((s) => s.host === hostname);
  if (!matchingSite) throw noDataError("RUM site", hostname);

  const rumDetailResp = await fetchRumSiteDetail(ctx, accountId, matchingSite.id);

  // ── Step 3: Extract zone and site info ─────────────────────
  const zoneInfo: ZoneInfo = {
    id: zoneResp.result.id,
    name: zoneResp.result.name,
    account_id: accountId,
  };

  const siteConfig: SiteConfig = {
    id: rumDetailResp.result.id,
    name: rumDetailResp.result.name,
    host: rumDetailResp.result.host,
    ruleset_id: rumDetailResp.result.ruleset_id,
    auto_install: rumDetailResp.result.auto_install,
    created: rumDetailResp.result.created,
    modified: rumDetailResp.result.modified,
  };

  // ── Step 4: Transform speed tests ─────────────────────────
  const allTests = testsResp.result?.tests ?? [];
  if (allTests.length === 0) throw noDataError("speed tests", params.page_url);

  const sorted = [...allTests].sort(
    (a, b) => new Date(a.created_on).getTime() - new Date(b.created_on).getTime(),
  );

  const { before, after } = segmentTests(sorted, params.regression_start_time ?? null);
  const delta = computeMetricsDelta(before, after);

  // ── Step 5: Format output ──────────────────────────────────
  const contextLine = `Performance regression analysis for ${params.page_url} in zone ${params.zone_id} — ${delta.test_counts.before} pre-regression and ${delta.test_counts.after} post-regression Observatory tests analyzed`;

  // Section 1: Regression Overview (KV_PAIRS)
  const overviewLines = [
    `Zone: ${zoneInfo.name} (${zoneInfo.id})`,
    `Page URL: ${params.page_url}`,
    `Regression Start: ${params.regression_start_time ?? "auto-detected (midpoint)"}`,
    `Region: ${params.region ?? "all regions"}`,
    `Total Tests: ${sorted.length} (${delta.test_counts.before} before, ${delta.test_counts.after} after)`,
  ];
  const overviewSection = `## Regression Overview\n${overviewLines.join("\n")}`;

  // Section 2: Metrics Comparison TABLE
  const metricsRows = buildMetricsComparisonRows(delta);
  const metricsHeaders = ["Metric", "Before Avg", "After Avg", "Delta", "Delta %", "Status"];
  const maxMetricsRows = getMaxResults("concise");
  const shownMetrics = metricsRows.slice(0, maxMetricsRows);
  const metricsCSV = formatCSV(metricsHeaders, shownMetrics);
  const metricsSection = `## Metrics Comparison (Before vs After)\n${metricsCSV}`;

  // Section 3: Performance Trend TABLE
  let trendSection: string;
  if (trendData.length === 0) {
    trendSection = `## Performance Trend\nNo trend data available`;
  } else {
    const trendRows = buildTrendRows(trendData);
    const maxTrendRows = getMaxResults("concise");
    const shownTrend = trendRows.slice(0, maxTrendRows);
    const trendHeaders = ["Timestamp", "LCP (ms)", "TTFB (ms)", "CLS", "Score"];
    const trendCSV = formatCSV(trendHeaders, shownTrend);
    trendSection = `## Performance Trend\n${trendCSV}`;
  }

  // Section 4: RUM Site Configuration (KV_PAIRS)
  const siteLines = [
    `Site ID: ${siteConfig.id}`,
    `Name: ${siteConfig.name}`,
    `Host: ${siteConfig.host}`,
    `Ruleset ID: ${siteConfig.ruleset_id}`,
    `Auto Install: ${siteConfig.auto_install}`,
    ...(siteConfig.created ? [`Created: ${siteConfig.created}`] : []),
    ...(siteConfig.modified ? [`Modified: ${siteConfig.modified}`] : []),
  ];
  const siteSection = `## RUM Site Configuration\n${siteLines.join("\n")}`;

  const content = `${contextLine}\n\n${overviewSection}\n\n${metricsSection}\n\n${trendSection}\n\n${siteSection}`;

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sorted.length, shownMetrics.length, 0,
  );

  // ── Step 6: Hints ──────────────────────────────────────────
  const hints: string[] = [
    "LCP (Largest Contentful Paint): Good < 2500ms, Needs Improvement 2500-4000ms, Poor > 4000ms",
    "TTFB (Time To First Byte): Good < 800ms, Needs Improvement 800-1800ms, Poor > 1800ms",
    "CLS (Cumulative Layout Shift): Good < 0.1, Needs Improvement 0.1-0.25, Poor > 0.25",
    "Performance Score: composite 0-100 score (100 = best). Degradation > 10 points is significant.",
    "Speed test metrics reflect Observatory (synthetic) tests from scheduled or on-demand runs, not real-user RUM data.",
  ];

  if (delta.lcp.delta_pct != null && delta.lcp.delta_pct > 20) {
    hints.push(`LCP degraded by ${delta.lcp.delta_pct}% — significant loading performance regression detected`);
  }
  if (delta.ttfb.delta_pct != null && delta.ttfb.delta_pct > 20) {
    hints.push(`TTFB degraded by ${delta.ttfb.delta_pct}% — origin server or network response time increase detected`);
  }
  if (delta.performance_score.delta != null && delta.performance_score.delta < -10) {
    hints.push(`Overall performance score dropped by ${delta.performance_score.delta} points — broad regression across multiple metrics`);
  }
  if (delta.test_counts.after < 3) {
    hints.push(`Only ${delta.test_counts.after} post-regression speed tests available — statistical confidence is low; trigger a new Observatory test to improve data quality`);
  }
  if (delta.test_counts.before < 3) {
    hints.push(`Only ${delta.test_counts.before} pre-regression baseline tests found — widen regression_start_time window earlier to capture more historical data`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
