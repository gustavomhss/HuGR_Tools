import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { IncidentTriageInput } from "./schema.js";
import type {
  IncidentTriageParams,
  ZoneResult,
  LoadBalancerResult,
  PoolResult,
  HealthCheckResult,
  WaitingRoomResult,
  ZoneInfo,
  PoolDetail,
  LbWithPools,
  HealthCheckDetail,
  WaitingRoomDetail,
  BlastRadius,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void IncidentTriageInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZoneResult>> {
  return ctx.provider.get<ZoneResult>(`/zones/${zoneId}`, {});
}

async function fetchLoadBalancers(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<LoadBalancerResult[]>> {
  return ctx.provider.get<LoadBalancerResult[]>(`/zones/${zoneId}/load_balancers`, {});
}

async function fetchPools(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PoolResult[]>> {
  return ctx.provider.get<PoolResult[]>(`/accounts/${accountId}/load_balancers/pools`, {});
}

async function fetchHealthChecks(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<HealthCheckResult[]>> {
  return ctx.provider.get<HealthCheckResult[]>(`/zones/${zoneId}/healthchecks`, {});
}

async function fetchWaitingRooms(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<WaitingRoomResult[]>> {
  return ctx.provider.get<WaitingRoomResult[]>(`/zones/${zoneId}/waiting_rooms`, {});
}

// ─── Transform helpers ───────────────────────────────────────────

function extractZoneInfo(response: CloudflareResponse<ZoneResult>): ZoneInfo {
  const r = response.result;
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    account_id: r.account.id,
    account_name: r.account.name,
  };
}

function filterLoadBalancers(
  lbs: LoadBalancerResult[],
  lbId: string | undefined,
): LoadBalancerResult[] {
  if (!lbId) return lbs;
  return lbs.filter((lb) => lb.id === lbId);
}

function computePoolDetails(pools: PoolResult[]): PoolDetail[] {
  return pools.map((p) => ({
    id: p.id,
    name: p.name,
    enabled: p.enabled,
    healthy: p.healthy === true ? true : p.healthy === false ? false : null,
    unhealthy_origins: p.origins
      .filter((o) => o.enabled && o.healthy === false)
      .map((o) => ({ name: o.name, address: o.address })),
    total_origins: p.origins.length,
    monitor_id: p.monitor,
  }));
}

function computeLbWithPools(
  lbs: LoadBalancerResult[],
  pools: PoolDetail[],
): LbWithPools[] {
  return lbs.map((lb) => ({
    ...lb,
    pools: lb.default_pools.map(
      (poolId) =>
        pools.find((p) => p.id === poolId) ?? {
          id: poolId,
          name: poolId,
          enabled: false,
          healthy: null,
          unhealthy_origins: [],
          total_origins: 0,
          monitor_id: "",
        },
    ),
    fallback_pool_detail: pools.find((p) => p.id === lb.fallback_pool) ?? null,
  }));
}

function extractHealthChecks(raw: HealthCheckResult[]): HealthCheckDetail[] {
  return raw.map((h) => ({
    id: h.id,
    name: h.name,
    address: h.address,
    type: h.type,
    enabled: h.enabled,
    status: h.status,
    failure_reason: h.failure_reason ?? null,
  }));
}

function extractWaitingRooms(raw: WaitingRoomResult[]): WaitingRoomDetail[] {
  return raw.map((w) => ({
    id: w.id,
    name: w.name,
    host: w.host,
    path: w.path,
    enabled: w.enabled,
    queueing_method: w.queueing_method,
    new_users_per_minute: w.new_users_per_minute,
    total_active_users: w.total_active_users,
  }));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeBlastRadius(
  lbWithPools: LbWithPools[],
  poolDetails: PoolDetail[],
  healthchecks: HealthCheckDetail[],
  waitingRooms: WaitingRoomDetail[],
): BlastRadius {
  return {
    affected_lb_count: lbWithPools.length,
    unhealthy_pool_count: poolDetails.filter((p) => p.healthy === false).length,
    failing_healthcheck_count: healthchecks.filter((h) => h.status === "unhealthy").length,
    active_waiting_rooms: waitingRooms.filter((w) => w.enabled === true).length,
    unhealthy_pool_names: poolDetails.filter((p) => p.healthy === false).map((p) => p.name),
  };
}

function deriveEscalation(blast: BlastRadius, incidentType: string): string {
  if (blast.unhealthy_pool_count > 0 && blast.failing_healthcheck_count > 0) {
    return "P1_ESCALATE";
  }
  if (blast.unhealthy_pool_count > 0 || blast.failing_healthcheck_count > 0) {
    return "P2_MONITOR";
  }
  if (incidentType === "traffic_surge" && blast.active_waiting_rooms > 0) {
    return "P2_MONITOR";
  }
  return "P3_WATCH";
}

// ─── Output builder ──────────────────────────────────────────────

function buildOutput(
  zone: ZoneInfo,
  lbWithPools: LbWithPools[],
  healthchecks: HealthCheckDetail[],
  waitingRooms: WaitingRoomDetail[],
  blast: BlastRadius,
  escalation: string,
  params: IncidentTriageParams,
  maxLbRows: number,
): string {
  const incidentType = params.incident_type ?? "pool_failover";
  const contextLine = `Triage for zone ${zone.name} (${zone.id}) | ${incidentType} | ${blast.affected_lb_count} load balancers, ${blast.unhealthy_pool_count} unhealthy pools`;

  const summaryLines = [
    `Zone: ${zone.name} (${zone.id})`,
    `Account: ${zone.account_name} (${zone.account_id})`,
    `Zone Status: ${zone.status}`,
    `Incident Type: ${incidentType}`,
    ...(params.service_name ? [`Service: ${params.service_name}`] : []),
  ];

  const lbPoolRows: Record<string, string>[] = [];
  for (const lb of lbWithPools) {
    for (const pool of lb.pools) {
      lbPoolRows.push({
        "LB Name": lb.name,
        "Pool Name": pool.name,
        "Pool Healthy": pool.healthy === null ? "Unknown" : String(pool.healthy),
        "Unhealthy Origins":
          pool.unhealthy_origins.map((o) => `${o.name} (${o.address})`).join("; ") || "None",
      });
    }
  }
  const shownLbRows = lbPoolRows.slice(0, maxLbRows);
  const lbPoolContent =
    shownLbRows.length > 0
      ? formatCSV(
          ["LB Name", "Pool Name", "Pool Healthy", "Unhealthy Origins"],
          shownLbRows,
        )
      : "No load balancer pool data available";

  const hcRows: Record<string, string>[] = healthchecks.map((h) => ({
    "Name": h.name,
    "Target Address": h.address,
    "Type": h.type,
    "Status": h.status,
    "Failure Reason": h.failure_reason ?? "N/A",
  }));
  const hcContent =
    hcRows.length > 0
      ? formatCSV(
          ["Name", "Target Address", "Type", "Status", "Failure Reason"],
          hcRows,
        )
      : "No health check data available";

  const wrRows: Record<string, string>[] = waitingRooms.map((w) => ({
    "Name": w.name,
    "Host": w.host,
    "Path": w.path,
    "Enabled": String(w.enabled),
    "Queueing Method": w.queueing_method,
  }));
  const wrContent =
    wrRows.length > 0
      ? formatCSV(
          ["Name", "Host", "Path", "Enabled", "Queueing Method"],
          wrRows,
        )
      : "No waiting room data available";

  const blastLines = [
    `Affected LBs: ${blast.affected_lb_count}`,
    `Unhealthy Pools: ${blast.unhealthy_pool_count}`,
    `Failing Health Checks: ${blast.failing_healthcheck_count}`,
    `Active Waiting Rooms: ${blast.active_waiting_rooms}`,
    `Escalation: ${escalation}`,
    ...(blast.unhealthy_pool_names.length > 0
      ? [`Unhealthy Pool Names: ${blast.unhealthy_pool_names.join(", ")}`]
      : []),
  ];

  return [
    `${contextLine}\n\n## Triage Summary\n${summaryLines.join("\n")}`,
    `## Load Balancer Pool Health\n${lbPoolContent}`,
    `## Health Check Status\n${hcContent}`,
    `## Waiting Room Status\n${wrContent}`,
    `## Blast Radius & Escalation\n${blastLines.join("\n")}`,
  ].join("\n\n");
}

// ─── Hints builder ───────────────────────────────────────────────

function buildHints(
  blast: BlastRadius,
  escalation: string,
  lbList: LoadBalancerResult[],
  params: IncidentTriageParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Pool healthy field: true = all origins passing health checks, false = one or more origins failing",
    "Health check status values: healthy, unhealthy, inactive",
    "Waiting room queueing_method values: fifo (first-in-first-out), random, passthrough (no queue), reject (block new users)",
    "Account-level pool data covers all zones — cross-zone pool sharing is common in multi-zone deployments",
    "PagerDuty alert metadata (severity, runbook URL, history) is not available through the Cloudflare API and requires external lookup",
  ];

  if (blast.unhealthy_pool_count > 0) {
    hints.push(
      `${blast.unhealthy_pool_count} pool(s) are currently unhealthy — origin failover may be in progress: ${blast.unhealthy_pool_names.join(", ")}`,
    );
  }
  if (blast.failing_healthcheck_count > 0) {
    hints.push(
      `${blast.failing_healthcheck_count} health check(s) are failing — origin availability is impacted`,
    );
  }
  if (blast.active_waiting_rooms > 0 && params.incident_type === "traffic_surge") {
    hints.push(
      `${blast.active_waiting_rooms} waiting room(s) are active — traffic surge protection is currently engaged`,
    );
  }
  if (escalation === "P1_ESCALATE") {
    hints.push(
      "Both pool health and health check signals are failing simultaneously — immediate escalation recommended",
    );
  }
  if (lbList.length === 0) {
    hints.push(
      "No load balancers found in this zone — verify zone_id is correct or that load balancing is configured for this zone",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const incidentTriageHandler = async (
  rawParams: IncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as IncidentTriageParams;

  // Step 1: Fetch zone (c1 — CRITICAL, sequential)
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  const zone = extractZoneInfo(zoneResponse);

  // Step 2: Parallel fetch (c2, c3, c4, c5)
  const [lbResult, poolResult, hcResult, wrResult] = await Promise.allSettled([
    fetchLoadBalancers(ctx, params.zone_id),
    fetchPools(ctx, zone.account_id),
    fetchHealthChecks(ctx, params.zone_id),
    fetchWaitingRooms(ctx, params.zone_id),
  ]);

  const degraded: string[] = [];
  const rawLBs = lbResult.status === "fulfilled" ? lbResult.value.result : [];
  const rawPools = poolResult.status === "fulfilled" ? poolResult.value.result : [];
  const rawHCs = hcResult.status === "fulfilled" ? hcResult.value.result : [];
  const rawWRs = wrResult.status === "fulfilled" ? wrResult.value.result : [];
  if (lbResult.status === "rejected") degraded.push("LoadBalancer");
  if (poolResult.status === "rejected") degraded.push("Pool");
  if (hcResult.status === "rejected") degraded.push("HealthCheck");
  if (wrResult.status === "rejected") degraded.push("WaitingRoom");

  // Step 3: Transform
  const lbList = filterLoadBalancers(rawLBs, params.load_balancer_id);
  const poolDetails = computePoolDetails(rawPools);
  const lbWithPools = computeLbWithPools(lbList, poolDetails);
  const healthchecks = extractHealthChecks(rawHCs);
  const waitingRooms = extractWaitingRooms(rawWRs);
  const blastRadius = computeBlastRadius(lbWithPools, poolDetails, healthchecks, waitingRooms);
  const escalation = deriveEscalation(blastRadius, params.incident_type ?? "pool_failover");

  // Step 4: Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxLbRows = getMaxResults("concise");
  const totalLbRows = lbWithPools.reduce((acc, lb) => acc + lb.pools.length, 0);
  const shownLbRows = Math.min(totalLbRows, maxLbRows);
  const content = buildOutput(
    zone, lbWithPools, healthchecks, waitingRooms, blastRadius, escalation, params, maxLbRows,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalLbRows, shownLbRows, 0,
  );

  // Step 5: Hints
  const hints = buildHints(blastRadius, escalation, lbList, params, degraded);

  return { content: trimmed, hints, pagination };
};
