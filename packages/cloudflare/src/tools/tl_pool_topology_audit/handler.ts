import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PoolTopologyAuditParams,
  LoadBalancerConfig,
  PoolRole,
  ZoneInfo,
  NamingConflict,
  HealthCheckItem,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── API response shapes ──────────────────────────────────────────

interface LoadBalancerResult {
  id: string;
  name: string;
  enabled: boolean;
  description?: string;
  steering_policy: string;
  default_pools?: string[];
  fallback_pool?: string;
  region_pools?: Record<string, string[]>;
  pop_pools?: Record<string, string[]>;
  proxied: boolean;
  ttl: number;
}

interface LoadBalancerListItem {
  id: string;
  name: string;
  enabled: boolean;
  default_pools?: string[];
  fallback_pool?: string;
  steering_policy: string;
}

interface ZoneResult {
  id: string;
  name: string;
  status: string;
  name_servers?: string[];
  plan?: { name: string };
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchLoadBalancer(
  ctx: ToolContext<CloudflareClient>,
  params: PoolTopologyAuditParams,
): Promise<LoadBalancerResult> {
  const resp = await ctx.provider.get<LoadBalancerResult>(
    `/zones/${params.zone_id}/load_balancers/${params.load_balancer_id}`,
  );
  return resp.result;
}

async function fetchLoadBalancers(
  ctx: ToolContext<CloudflareClient>,
  params: PoolTopologyAuditParams,
): Promise<LoadBalancerListItem[]> {
  const resp = await ctx.provider.get<LoadBalancerListItem[]>(
    `/zones/${params.zone_id}/load_balancers`,
  );
  return resp.result ?? [];
}

async function fetchHealthChecks(
  ctx: ToolContext<CloudflareClient>,
  params: PoolTopologyAuditParams,
): Promise<HealthCheckItem[]> {
  const resp = await ctx.provider.get<HealthCheckItem[]>(
    `/zones/${params.zone_id}/healthchecks`,
  );
  return resp.result ?? [];
}

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  params: PoolTopologyAuditParams,
): Promise<ZoneResult | null> {
  const resp = await ctx.provider.get<ZoneResult>(
    `/zones/${params.zone_id}`,
  );
  return resp.result ?? null;
}

// ─── Transform helpers ────────────────────────────────────────────

function extractLbConfig(result: LoadBalancerResult): LoadBalancerConfig {
  return {
    id: result.id,
    name: result.name,
    enabled: result.enabled,
    description: result.description ?? "",
    steering_policy: result.steering_policy,
    default_pools: result.default_pools ?? [],
    fallback_pool: result.fallback_pool ?? "",
    region_pools: result.region_pools ?? {},
    pop_pools: result.pop_pools ?? {},
    proxied: result.proxied,
    ttl: result.ttl,
  };
}

function computePoolRoles(lbConfig: LoadBalancerConfig): PoolRole[] {
  const seen = new Set<string>();
  const roles: PoolRole[] = [];

  for (const poolId of lbConfig.default_pools) {
    if (!seen.has(poolId)) {
      seen.add(poolId);
      roles.push({ pool_id: poolId, role: "default" });
    }
  }

  if (lbConfig.fallback_pool && !seen.has(lbConfig.fallback_pool)) {
    seen.add(lbConfig.fallback_pool);
    roles.push({ pool_id: lbConfig.fallback_pool, role: "fallback" });
  }

  for (const [regionCode, poolIds] of Object.entries(lbConfig.region_pools)) {
    for (const poolId of poolIds) {
      if (!seen.has(poolId)) {
        seen.add(poolId);
        roles.push({ pool_id: poolId, role: `region:${regionCode}` });
      }
    }
  }

  return roles;
}

function filterNamingConflicts(
  lbList: Array<{ id: string; name: string }>,
  params: PoolTopologyAuditParams,
): NamingConflict[] {
  if (!params.pool_name_prefix) return [];
  const prefix = params.pool_name_prefix.toLowerCase();
  return lbList
    .filter(
      (lb) =>
        lb.id !== params.load_balancer_id &&
        lb.name.toLowerCase().startsWith(prefix),
    )
    .map((lb) => ({ id: lb.id, name: lb.name }));
}

function extractZoneInfo(zoneResult: ZoneResult | null): ZoneInfo | null {
  if (!zoneResult) return null;
  return {
    name: zoneResult.name,
    status: zoneResult.status,
    name_servers: zoneResult.name_servers ?? [],
    plan_name: zoneResult.plan?.name ?? "Unknown",
    zoneReady: zoneResult.status === "active",
  };
}

// ─── Output format helpers ────────────────────────────────────────

function buildLbConfigSection(lbConfig: LoadBalancerConfig): string {
  return [
    "## Load Balancer Configuration",
    `ID: ${lbConfig.id}`,
    `Name: ${lbConfig.name}`,
    `Enabled: ${lbConfig.enabled}`,
    `Description: ${lbConfig.description || "(none)"}`,
    `Steering Policy: ${lbConfig.steering_policy}`,
    `Default Pools: ${lbConfig.default_pools.join(", ") || "(none)"}`,
    `Fallback Pool: ${lbConfig.fallback_pool || "(none)"}`,
    `Proxied: ${lbConfig.proxied}`,
    `TTL: ${lbConfig.ttl}`,
  ].join("\n");
}

function buildPoolTopologySection(poolRoles: PoolRole[], steeringPolicy: string): string {
  const header = "## Pool Topology";
  if (poolRoles.length === 0) {
    return `${header}\n(No pools assigned)`;
  }
  const rows: Record<string, string>[] = poolRoles.map((r) => ({
    "Pool ID": r.pool_id,
    "Role": r.role,
    "Steering Policy": steeringPolicy,
  }));
  const csv = formatCSV(
    ["Pool ID", "Role", "Steering Policy"],
    rows,
  );
  return `${header}\n${csv}`;
}

function buildHealthChecksSection(hcShown: HealthCheckItem[]): string {
  const header = "## Zone Health Checks";
  if (hcShown.length === 0) {
    return `${header}\n(No health checks found)`;
  }
  const rows: Record<string, string>[] = hcShown.map((hc) => ({
    "Name": hc.name,
    "Type": hc.type,
    "Address": hc.address,
    "Status": hc.status,
    "Enabled": String(hc.enabled),
    "Interval (s)": String(hc.interval),
  }));
  const csv = formatCSV(
    ["Name", "Type", "Address", "Status", "Enabled", "Interval (s)"],
    rows,
  );
  return `${header}\n${csv}`;
}

function buildZoneDnsSection(zoneInfo: ZoneInfo | null): string {
  const header = "## Zone DNS Readiness";
  if (!zoneInfo) {
    return `${header}\n(Zone data unavailable)`;
  }
  return [
    header,
    `Zone Name: ${zoneInfo.name}`,
    `Status: ${zoneInfo.status}`,
    `DNS Ready: ${zoneInfo.zoneReady}`,
    `Plan: ${zoneInfo.plan_name}`,
    `Name Servers: ${zoneInfo.name_servers.join(", ")}`,
  ].join("\n");
}

function buildNamingConflictSection(conflicts: NamingConflict[], prefix: string): string {
  const header = "## Naming Conflict Check";
  if (!prefix) {
    return `${header}\n(No prefix specified — conflict check skipped)`;
  }
  if (conflicts.length === 0) {
    return `${header}\nNo naming conflicts found for prefix '${prefix}'`;
  }
  const items = conflicts.map((c) => `- ${c.name} (ID: ${c.id})`).join("\n");
  return `${header}\nLoad balancers matching prefix '${prefix}':\n${items}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const poolTopologyAuditHandler = async (
  rawParams: PoolTopologyAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PoolTopologyAuditParams;

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchLoadBalancer(ctx, params),
    fetchLoadBalancers(ctx, params),
    fetchHealthChecks(ctx, params),
    fetchZone(ctx, params),
  ]);

  if (r1.status === "rejected") throw noDataError("load balancer", params.load_balancer_id);
  if (r2.status === "rejected") throw noDataError("load balancers", params.zone_id);

  const degraded: string[] = [];
  const healthChecks: HealthCheckItem[] =
    r3.status === "fulfilled" ? r3.value : [];
  if (r3.status === "rejected") degraded.push("HealthCheck");
  const zoneResult = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("Zone");

  // Step 2: Transform
  const lbConfig = extractLbConfig(r1.value);
  const poolRoles = computePoolRoles(lbConfig);
  const namingConflicts = filterNamingConflicts(r2.value, params);
  const zoneInfo = extractZoneInfo(zoneResult);
  const auditReport = {
    lb: lbConfig,
    poolRoles,
    healthChecks,
    namingConflicts,
    zone: zoneInfo,
    poolCount: poolRoles.length,
    healthCheckCount: healthChecks.length,
    conflictCount: namingConflicts.length,
  };

  // Step 3: Format output
  const maxHcResults = getMaxResults("concise");
  const hcShown = healthChecks.slice(0, maxHcResults);
  const contextLine =
    `Audit for load balancer ${params.load_balancer_id} in zone ${params.zone_id}` +
    ` — ${auditReport.poolCount} pools, ${auditReport.healthCheckCount} health checks,` +
    ` ${auditReport.conflictCount} naming conflicts`;
  const sections = [
    contextLine,
    buildLbConfigSection(lbConfig),
    buildPoolTopologySection(poolRoles, lbConfig.steering_policy),
    buildHealthChecksSection(hcShown),
    buildZoneDnsSection(zoneInfo),
    buildNamingConflictSection(namingConflicts, params.pool_name_prefix ?? ""),
  ];
  const content = sections.join("\n\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, healthChecks.length, hcShown.length, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Load balancer steering policies: off=failover order using default_pools array sequence, geo=Cloudflare region-based routing, random=random selection weighted, dynamic_latency=lowest RTT origin wins, proximity=geographically nearest origin, least_outstanding_requests=origin with fewest active connections",
    "Zone status must be 'active' for load balancer traffic to route correctly; a status of 'pending' or 'initializing' indicates DNS propagation is incomplete",
    "Pool IDs listed in default_pools are evaluated in order when steering_policy is 'off' — the first healthy pool receives all traffic",
    "Zone health checks (/zones/{zone_id}/healthchecks) are standalone monitors for origin health and are distinct from load balancer pool monitors (/accounts/{account_id}/load_balancers/monitors)",
  ];
  if (!auditReport.lb.enabled) {
    hints.push(
      `Load balancer '${auditReport.lb.name}' is currently disabled — traffic will not route through any configured pools until it is re-enabled`,
    );
  }
  if (auditReport.conflictCount > 0 && params.pool_name_prefix) {
    hints.push(
      `${auditReport.conflictCount} load balancer(s) in zone already match prefix '${params.pool_name_prefix}' — verify naming uniqueness before deploying new origin pool to avoid routing ambiguity`,
    );
  }
  if (auditReport.zone !== null && !auditReport.zone.zoneReady) {
    hints.push(
      `Zone '${auditReport.zone.name}' status is '${auditReport.zone.status}' — DNS propagation may be incomplete; load balancer routing will not activate until zone status is 'active'`,
    );
  }
  if (auditReport.poolCount === 0) {
    hints.push(
      "Load balancer has no pools assigned in default_pools, fallback_pool, or region_pools — configure at least one pool before origin deployment",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
