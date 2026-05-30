import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { FirewallEffectivenessAuditInput } from "./schema.js";
import type { FirewallEffectivenessAuditParams } from "./types.js";
import type {
  DnsFirewallCluster,
  DnsFirewallConfig,
  AnalyticsResult,
  AnalyticsTotals,
  AnalyticsQuery,
  AnalyticsData,
  ZoneRecord,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDnsFirewallList(
  ctx: ToolContext<CloudflareClient>,
  params: FirewallEffectivenessAuditParams,
): Promise<DnsFirewallCluster[]> {
  const resp = await ctx.provider.get<DnsFirewallCluster[]>(
    `/accounts/${params.account_id}/dns_firewall`,
  );
  return resp.result ?? [];
}

async function fetchDnsFirewallDetails(
  ctx: ToolContext<CloudflareClient>,
  params: FirewallEffectivenessAuditParams,
): Promise<DnsFirewallConfig> {
  const resp = await ctx.provider.get<DnsFirewallConfig>(
    `/accounts/${params.account_id}/dns_firewall/${params.dns_firewall_id}`,
  );
  return resp.result;
}

async function fetchDnsAnalytics(
  ctx: ToolContext<CloudflareClient>,
  params: FirewallEffectivenessAuditParams,
): Promise<AnalyticsResult> {
  const queryParams: Record<string, string> = {
    metrics: "queryCount,uncachedCount,staleCount,responseTime",
  };
  if (params.since) queryParams.since = params.since;
  if (params.until) queryParams.until = params.until;
  const resp = await ctx.provider.get<AnalyticsResult>(
    `/accounts/${params.account_id}/dns_firewall/${params.dns_firewall_id}/dns_analytics/report`,
    queryParams,
  );
  return resp.result;
}

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  params: FirewallEffectivenessAuditParams,
): Promise<ZoneRecord[]> {
  const resp = await ctx.provider.get<ZoneRecord[]>("/zones", {
    "account.id": params.account_id,
    per_page: "50",
  });
  return resp.result ?? [];
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeAnalyticsData(totals: AnalyticsTotals, query: AnalyticsQuery): AnalyticsData {
  const { queryCount, uncachedCount, staleCount, responseTime } = totals;
  const cacheHitRate =
    queryCount === 0
      ? null
      : Math.round(((queryCount - uncachedCount) / queryCount) * 100 * 100) / 100;
  const analyticsWindow =
    query.since && query.until ? `${query.since} to ${query.until}` : null;
  return { queryCount, uncachedCount, staleCount, avgResponseTimeMs: responseTime, cacheHitRate, analyticsWindow };
}

// ─── Handler ──────────────────────────────────────────────────────

export const firewallEffectivenessAuditHandler = async (
  params: FirewallEffectivenessAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1a: Parallel fetch — c1 (list, CRITICAL) and c4 (zones, ENRICHMENT)
  const [r1, r4] = await Promise.allSettled([
    fetchDnsFirewallList(ctx, params),
    fetchZones(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("DnsFirewall", "firewall effectiveness audit");

  const clusterList = r1.value;
  const clusterOverview = clusterList.find((c) => c.id === params.dns_firewall_id);
  if (!clusterOverview) throw noDataError("DnsFirewall", `cluster ${params.dns_firewall_id}`);

  // Step 1b: Parallel fetch — c2 (details, CRITICAL) and c3 (analytics, CRITICAL/FALLBACK)
  const [r2, r3] = await Promise.allSettled([
    fetchDnsFirewallDetails(ctx, params),
    fetchDnsAnalytics(ctx, params),
  ]);

  if (r2.status === "rejected") throw noDataError("DnsFirewall", "firewall configuration");
  const clusterConfig = r2.value;

  const fallbackAnalyticsResult: AnalyticsResult = {
    rows: 0,
    data: [],
    totals: { queryCount: 0, uncachedCount: 0, staleCount: 0, responseTime: 0 },
    query: { dimensions: [], metrics: [] },
  };
  const analyticsResult = r3.status === "fulfilled" ? r3.value : fallbackAnalyticsResult;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("DnsAnalytics");

  const zonesRaw = r4.status === "fulfilled" ? r4.value : [];
  if (r4.status === "rejected") degraded.push("Zone");

  // Step 2: Transform
  const analyticsData = computeAnalyticsData(analyticsResult.totals, analyticsResult.query);
  const zones = zonesRaw.filter((z) => z.account.id === params.account_id);

  // Step 3: Format output
  const configHeaders = ["Field", "Value"];
  const configRows: Record<string, string>[] = [
    { "Field": "Cluster Name", "Value": clusterConfig.name },
    { "Field": "Upstream IPs", "Value": clusterConfig.upstream_ips.join(", ") || "None" },
    { "Field": "Upstream Count", "Value": String(clusterConfig.upstream_ips.length) },
    { "Field": "Attack Mitigation", "Value": String(clusterConfig.attack_mitigation.enabled) },
    { "Field": "Only When Upstream Unhealthy", "Value": String(clusterConfig.attack_mitigation.only_when_upstream_unhealthy) },
    { "Field": "Min TTL (s)", "Value": String(clusterConfig.minimum_ttl) },
    { "Field": "Max TTL (s)", "Value": String(clusterConfig.maximum_ttl) },
    { "Field": "Negative Cache TTL (s)", "Value": String(clusterConfig.negative_cache_ttl) },
    { "Field": "Rate Limit", "Value": String(clusterConfig.ratelimit) },
    { "Field": "Retries", "Value": String(clusterConfig.retries) },
    { "Field": "Nameservers", "Value": clusterConfig.nameservers.join(", ") || "None" },
    { "Field": "Modified On", "Value": clusterConfig.modified_on },
  ];

  const analyticsHeaders = ["Metric", "Value"];
  const analyticsRows: Record<string, string>[] = [
    { "Metric": "Total Queries", "Value": String(analyticsData.queryCount) },
    { "Metric": "Uncached Queries", "Value": String(analyticsData.uncachedCount) },
    { "Metric": "Stale Queries", "Value": String(analyticsData.staleCount) },
    { "Metric": "Avg Response Time (ms)", "Value": String(analyticsData.avgResponseTimeMs) },
    { "Metric": "Cache Hit Rate", "Value": analyticsData.cacheHitRate !== null ? `${analyticsData.cacheHitRate}%` : "N/A" },
    { "Metric": "Time Window", "Value": analyticsData.analyticsWindow ?? "Unknown" },
  ];

  const maxZones = getMaxResults("concise");
  const totalZones = zones.length;
  const shownZonesList = zones.slice(0, maxZones);
  const zoneRows: Record<string, string>[] = shownZonesList.map((z) => ({
    "Zone": z.name,
    "Status": z.status,
    "Name Servers": z.name_servers.join(", "),
  }));

  const configCsv = formatCSV(configHeaders, configRows);
  const analyticsCsv = formatCSV(analyticsHeaders, analyticsRows);
  const zoneCsv =
    zoneRows.length > 0
      ? formatCSV(["Zone", "Status", "Name Servers"], zoneRows)
      : "No zone data available";

  const analyticsWindow = analyticsData.analyticsWindow ?? "unknown window";
  const contextLine = `DNS Firewall audit for cluster ${params.dns_firewall_id} in account ${params.account_id} — ${analyticsData.queryCount} total queries over ${analyticsWindow}, ${totalZones} zones reviewed`;

  const content = [
    contextLine,
    "",
    "## Cluster Configuration",
    configCsv,
    "",
    "## Query Analytics",
    analyticsCsv,
    "",
    "## Zone Compatibility",
    zoneCsv,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalZones, shownZonesList.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "responseTime is measured in milliseconds; values above 100ms may indicate upstream nameserver latency issues.",
    "uncachedCount reflects DNS queries that bypassed the cache and were forwarded to upstream resolvers.",
    "attack_mitigation.enabled=true means the cluster actively mitigates attacks by rate-limiting or dropping queries.",
    "negative_cache_ttl controls how long NXDOMAIN responses are cached to reduce upstream resolver load.",
  ];

  if (!clusterConfig.attack_mitigation.enabled) {
    hints.push(
      "Attack mitigation is disabled on this cluster. Enable it to protect upstream resolvers from amplification attacks.",
    );
  }
  if (analyticsData.cacheHitRate !== null && analyticsData.cacheHitRate < 50) {
    hints.push(
      `Cache hit rate is ${analyticsData.cacheHitRate}%, below the 50% threshold. Review TTL settings — minimum_ttl=${clusterConfig.minimum_ttl}s, maximum_ttl=${clusterConfig.maximum_ttl}s.`,
    );
  }
  if (clusterConfig.upstream_ips.length === 0) {
    hints.push(
      "No upstream IPs configured. The firewall cluster cannot forward queries without at least one upstream nameserver IP.",
    );
  }
  if (analyticsData.avgResponseTimeMs > 100) {
    hints.push(
      `Average response time is ${analyticsData.avgResponseTimeMs}ms. Investigate upstream nameserver latency or consider adding additional upstream IPs for redundancy.`,
    );
  }
  if (zones.length === 0) {
    hints.push(
      `No zones found for account ${params.account_id}. Zone compatibility data is unavailable — verify the account has active zones.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — schema is used for registration
void FirewallEffectivenessAuditInput;
