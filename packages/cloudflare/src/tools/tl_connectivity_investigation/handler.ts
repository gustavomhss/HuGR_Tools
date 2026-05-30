// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  ConnectivityInvestigationParams,
  DexTestEntry,
  FleetTimePoint,
  WarpChangeEvent,
  TunnelEntry,
  GatewayConfigResult,
  FleetTimelineEntry,
  ChangeEventGroup,
  TunnelHealthEntry,
  GatewaySettingPair,
  CorrelatedTimelineEntry,
  BottleneckAssessment,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDexTests(
  ctx: ToolContext<CloudflareClient>,
  params: ConnectivityInvestigationParams,
): Promise<CloudflareResponse<DexTestEntry[]>> {
  const queryParams: Record<string, string> = {
    from: params.time_from,
    to: params.time_to,
  };
  return ctx.provider.get<DexTestEntry[]>(
    `/accounts/${params.account_id}/dex/tests/overview`,
    queryParams,
  );
}

async function fetchFleetStatus(
  ctx: ToolContext<CloudflareClient>,
  params: ConnectivityInvestigationParams,
): Promise<CloudflareResponse<{ time_series: FleetTimePoint[] }>> {
  const queryParams: Record<string, string> = {
    from: params.time_from,
    to: params.time_to,
  };
  if (params.region) queryParams.colo = params.region;
  return ctx.provider.get<{ time_series: FleetTimePoint[] }>(
    `/accounts/${params.account_id}/dex/fleet-status/over-time`,
    queryParams,
  );
}

async function fetchWarpChangeEvents(
  ctx: ToolContext<CloudflareClient>,
  params: ConnectivityInvestigationParams,
): Promise<CloudflareResponse<WarpChangeEvent[]>> {
  const queryParams: Record<string, string> = {
    from: params.time_from,
    to: params.time_to,
  };
  return ctx.provider.get<WarpChangeEvent[]>(
    `/accounts/${params.account_id}/dex/warp-change-events`,
    queryParams,
  );
}

async function fetchTunnels(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<TunnelEntry[]>> {
  return ctx.provider.get<TunnelEntry[]>(
    `/accounts/${accountId}/cfd_tunnel`,
    { is_deleted: "false" },
  );
}

async function fetchGatewayConfig(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<GatewayConfigResult>> {
  return ctx.provider.get<GatewayConfigResult>(
    `/accounts/${accountId}/gateway/configuration`,
  );
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function computeFleetTimeline(timeSeries: FleetTimePoint[]): FleetTimelineEntry[] {
  return timeSeries.map((point, i) => {
    const prev = i > 0 ? timeSeries[i - 1] : null;
    const delta_disconnected = prev
      ? point.disconnected_device_count - prev.disconnected_device_count
      : 0;
    return {
      timestamp: point.timestamp,
      connected_device_count: point.connected_device_count,
      disconnected_device_count: point.disconnected_device_count,
      delta_disconnected,
      spike: i > 0 && delta_disconnected > 10,
    };
  });
}

function groupChangeEventsByColo(
  events: WarpChangeEvent[],
  region?: string,
): ChangeEventGroup[] {
  const filtered = region
    ? events.filter(e => e.colo.toLowerCase().includes(region.toLowerCase()))
    : events;
  const groupMap = new Map<string, WarpChangeEvent[]>();
  for (const event of filtered) {
    const existing = groupMap.get(event.colo) ?? [];
    existing.push(event);
    groupMap.set(event.colo, existing);
  }
  return Array.from(groupMap.entries())
    .map(([colo, evts]) => ({
      colo,
      event_count: evts.length,
      event_types: [...new Set(evts.map(e => e.event_type))],
      events: evts,
    }))
    .sort((a, b) => b.event_count - a.event_count);
}

function computeTunnelHealth(
  tunnels: TunnelEntry[],
  tunnelId?: string,
): TunnelHealthEntry[] {
  let active = tunnels.filter(t => t.deleted_at === null);
  if (tunnelId) active = active.filter(t => t.id === tunnelId);
  return active.map(t => {
    const active_connections = t.connections.filter(c => c.status === "active").length;
    const health_status =
      t.status === "healthy" && active_connections > 0 ? "healthy" : "degraded";
    return {
      id: t.id,
      name: t.name,
      status: t.status,
      health_status,
      active_connections,
      colo_names: t.connections.map(c => c.colo_name),
    };
  });
}

function extractGatewaySettings(
  gatewayResult: GatewayConfigResult | undefined,
): GatewaySettingPair[] {
  if (!gatewayResult?.settings) return [];
  const s = gatewayResult.settings;
  return [
    { key: "TLS Decryption", value: String(s.tls_decrypt?.enabled ?? "unknown") },
    { key: "Browser Isolation", value: String(s.browser_isolation?.enabled ?? "unknown") },
    { key: "Activity Logging", value: String(s.activity_log?.enabled ?? "unknown") },
    { key: "FIPS Mode (TLS)", value: String(s.fips?.tls ?? "unknown") },
    { key: "Gateway Updated At", value: gatewayResult.updated_at ?? "unknown" },
  ];
}

function correlateTimeline(
  fleetTimeline: FleetTimelineEntry[],
  rawEvents: WarpChangeEvent[],
): CorrelatedTimelineEntry[] {
  return fleetTimeline.map(entry => {
    if (!entry.spike) return { ...entry, correlated_events: [] };
    const entryTs = new Date(entry.timestamp).getTime();
    const correlated_events = rawEvents.filter(
      e => Math.abs(new Date(e.timestamp).getTime() - entryTs) <= 60000,
    );
    return { ...entry, correlated_events };
  });
}

function computeBottleneckAssessment(
  investigationMode: string,
  activeTests: DexTestEntry[],
  tunnelHealth: TunnelHealthEntry[],
  correlatedTimeline: CorrelatedTimelineEntry[],
  changeEventsByColo: ChangeEventGroup[],
): BottleneckAssessment {
  const unhealthy_tunnel_count = tunnelHealth.filter(t => t.health_status === "degraded").length;
  const spike_count = correlatedTimeline.filter(e => e.spike && e.correlated_events.length > 0).length;
  const total_change_events = changeEventsByColo.reduce((sum, g) => sum + g.event_count, 0);
  const unhealthyNames = tunnelHealth
    .filter(t => t.health_status === "degraded")
    .map(t => t.name)
    .join(", ");
  let layer: string;
  let evidence: string;
  let degraded_test_count = 0;
  if (investigationMode === "degradation") {
    const degradedTests = activeTests.filter(t => t.avg_latency_ms > 200);
    degraded_test_count = degradedTests.length;
    if (unhealthy_tunnel_count > 0) {
      layer = "Cloudflare Tunnel";
      evidence = `Unhealthy tunnels: ${unhealthyNames}`;
    } else if (degradedTests.length > 0) {
      layer = "WARP Client or Upstream Provider";
      evidence = `DEX tests with elevated latency (>200ms): ${degradedTests.map(t => t.name).join(", ")}`;
    } else {
      layer = "No degradation detected";
      evidence = "All active DEX tests within normal latency thresholds";
    }
  } else {
    if (spike_count > 0) {
      layer = "WARP Change Event Triggered";
      evidence = `Fleet status drops correlated with WARP change events in ${spike_count} time window(s)`;
    } else if (unhealthy_tunnel_count > 0) {
      layer = "Tunnel Failure";
      evidence = `Degraded tunnels present during disconnect window: ${unhealthyNames}`;
    } else {
      layer = "Unknown";
      evidence =
        "No clear correlation found between fleet drops and WARP change events or tunnel failures — review raw change event log";
    }
  }
  return {
    layer,
    evidence,
    investigation_mode: investigationMode,
    degraded_test_count,
    unhealthy_tunnel_count,
    spike_count,
    total_change_events,
    active_test_count: activeTests.length,
  };
}

// ─── Format helpers ────────────────────────────────────────────────

function formatKVSection(title: string, pairs: GatewaySettingPair[]): string {
  if (pairs.length === 0) return `## ${title}\n(no data available)\n`;
  return `## ${title}\n${pairs.map(p => `${p.key}: ${p.value}`).join("\n")}\n`;
}

function formatListSection(title: string, items: string[]): string {
  if (items.length === 0) return `## ${title}\n(no data available)\n`;
  return `## ${title}\n${items.map(item => `• ${item}`).join("\n")}\n`;
}

function buildOutputContent(
  activeTests: DexTestEntry[],
  correlatedTimeline: CorrelatedTimelineEntry[],
  changeEventsByColo: ChangeEventGroup[],
  tunnelHealth: TunnelHealthEntry[],
  gatewaySettings: GatewaySettingPair[],
  assessment: BottleneckAssessment,
): string {
  const sections: string[] = [];
  const summaryPairs: GatewaySettingPair[] = [
    { key: "Investigation Mode", value: assessment.investigation_mode },
    { key: "Active DEX Tests", value: String(assessment.active_test_count) },
    { key: "Unhealthy Tunnels", value: String(assessment.unhealthy_tunnel_count) },
    { key: "Fleet Status Spikes", value: String(assessment.spike_count) },
    { key: "Total WARP Change Events", value: String(assessment.total_change_events) },
  ];
  sections.push(formatKVSection("Investigation Summary", summaryPairs));

  const dexHeaders = ["Test Name", "Type", "Target Host", "Device Count", "Avg Latency (ms)", "Status"];
  const dexRows: Record<string, string>[] = activeTests.map(t => ({
    "Test Name": t.name,
    "Type": t.kind,
    "Target Host": t.target_host,
    "Device Count": String(t.device_count),
    "Avg Latency (ms)": String(t.avg_latency_ms),
    "Status": t.status,
  }));
  const dexCSV = dexRows.length > 0
    ? formatCSV(dexHeaders, dexRows)
    : "(no active DEX tests)";
  sections.push(`## DEX Test Overview\n${dexCSV}\n`);

  const fleetHeaders = ["Timestamp", "Connected Devices", "Disconnected Devices", "Delta Disconnected", "Spike", "Correlated Events"];
  const fleetRows: Record<string, string>[] = correlatedTimeline.map(e => ({
    "Timestamp": e.timestamp,
    "Connected Devices": String(e.connected_device_count),
    "Disconnected Devices": String(e.disconnected_device_count),
    "Delta Disconnected": String(e.delta_disconnected),
    "Spike": String(e.spike),
    "Correlated Events": String(e.correlated_events.length),
  }));
  const fleetCSV = fleetRows.length > 0
    ? formatCSV(fleetHeaders, fleetRows)
    : "(no fleet status data)";
  sections.push(`## Fleet Status Timeline\n${fleetCSV}\n`);

  const warpHeaders = ["Colo", "Event Count", "Event Types"];
  const warpRows: Record<string, string>[] = changeEventsByColo.map(g => ({
    "Colo": g.colo,
    "Event Count": String(g.event_count),
    "Event Types": g.event_types.join(", "),
  }));
  const warpCSV = warpRows.length > 0
    ? formatCSV(warpHeaders, warpRows)
    : "(no WARP change events in this window)";
  sections.push(`## WARP Change Events by Colo\n${warpCSV}\n`);

  const tunnelHeaders = ["Tunnel Name", "Status", "Health Status", "Active Connections", "Colos"];
  const tunnelRows: Record<string, string>[] = tunnelHealth.map(t => ({
    "Tunnel Name": t.name,
    "Status": t.status,
    "Health Status": t.health_status,
    "Active Connections": String(t.active_connections),
    "Colos": t.colo_names.join(", "),
  }));
  const tunnelCSV = tunnelRows.length > 0
    ? formatCSV(tunnelHeaders, tunnelRows)
    : "(no tunnel data available)";
  sections.push(`## Tunnel Health\n${tunnelCSV}\n`);
  sections.push(formatKVSection("Gateway Configuration", gatewaySettings));
  sections.push(
    formatListSection("Bottleneck Isolation", [
      `Layer: ${assessment.layer}`,
      `Evidence: ${assessment.evidence}`,
    ]),
  );
  return sections.join("\n");
}

function buildHints(
  assessment: BottleneckAssessment,
  params: ConnectivityInvestigationParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "WARP change event types: connected, disconnected, reauth",
    "Fleet status delta spikes (>10 device delta between consecutive time buckets) are flagged as connectivity events requiring correlation",
    "Tunnel status values: healthy, degraded, down. Multiple connectors per tunnel indicate a high-availability configuration",
    "DEX test avg_latency_ms threshold for degradation detection: 200ms (HTTP tests)",
  ];
  if (assessment.unhealthy_tunnel_count > 0) {
    hints.push(
      `${assessment.unhealthy_tunnel_count} tunnel(s) in degraded state. Check connector health and verify colo coverage for affected tunnels`,
    );
  }
  if (assessment.spike_count === 0 && params.investigation_mode === "disconnection") {
    hints.push(
      "No fleet status spikes detected in this window. Verify the time_from/time_to parameters align with the reported incident timestamp",
    );
  }
  if (assessment.total_change_events === 0 && params.investigation_mode === "disconnection") {
    hints.push(
      "No WARP change events found in the specified time window. Consider widening the time range or confirming the event retention period for this account",
    );
  }
  if (assessment.degraded_test_count > 0 && params.investigation_mode === "degradation") {
    hints.push(
      `${assessment.degraded_test_count} DEX test(s) showing latency above 200ms. Use tl_dex_baseline_assessment to compare against historical baseline before the incident window`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const connectivityInvestigationHandler = async (
  rawParams: ConnectivityInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ConnectivityInvestigationParams;

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4, r5] = await Promise.allSettled([
    fetchDexTests(ctx, params),
    fetchFleetStatus(ctx, params),
    fetchWarpChangeEvents(ctx, params),
    fetchTunnels(ctx, params.account_id),
    fetchGatewayConfig(ctx, params.account_id),
  ]);

  // c1 is CRITICAL — fail fast if unavailable
  if (r1.status === "rejected") throw noDataError("DexTest", "connectivity investigation");
  const rawTests: DexTestEntry[] = r1.value.result ?? [];

  const degraded: string[] = [];
  const rawTimeSeries = r2.status === "fulfilled" ? (r2.value.result?.time_series ?? []) : [];
  if (r2.status === "rejected") degraded.push("FleetStatus");
  const rawEvents: WarpChangeEvent[] = r3.status === "fulfilled"
    ? (r3.value.result ?? [])
    : [];
  if (r3.status === "rejected") degraded.push("WarpChangeEvents");
  const rawTunnels: TunnelEntry[] = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  if (r4.status === "rejected") degraded.push("CloudflareTunnel");
  const gatewayResult = r5.status === "fulfilled" ? r5.value.result : undefined;
  if (r5.status === "rejected") degraded.push("ZeroTrustGateway");

  // Step 2: Transform
  let activeTests = rawTests.filter(t => t.status !== "inactive");
  if (params.dex_test_id) activeTests = activeTests.filter(t => t.test_id === params.dex_test_id);
  if (activeTests.length === 0) throw noDataError("DexTest", "no active tests found");

  const fleetTimeline = computeFleetTimeline(rawTimeSeries);
  const changeEventsByColo = groupChangeEventsByColo(rawEvents, params.region);
  const tunnelHealth = computeTunnelHealth(rawTunnels, params.tunnel_id);
  const gatewaySettings = extractGatewaySettings(gatewayResult);
  const correlatedTimeline = correlateTimeline(fleetTimeline, rawEvents);
  const assessment = computeBottleneckAssessment(
    params.investigation_mode,
    activeTests,
    tunnelHealth,
    correlatedTimeline,
    changeEventsByColo,
  );

  // Step 3: Format output
  const contextLine =
    `Fleet connectivity investigation (${params.investigation_mode} mode) — ` +
    `${assessment.active_test_count} DEX tests, ${assessment.total_change_events} WARP change events, ` +
    `${assessment.unhealthy_tunnel_count} unhealthy tunnels in window ${params.time_from} to ${params.time_to}`;
  const rawContent = `${contextLine}\n\n${buildOutputContent(activeTests, correlatedTimeline, changeEventsByColo, tunnelHealth, gatewaySettings, assessment)}`;

  // Step 4: Apply token budget
  const budget = getTokenBudget("concise", ctx.env);
  const total = activeTests.length + correlatedTimeline.length + changeEventsByColo.length + tunnelHealth.length;
  const maxResults = getMaxResults("concise");
  const shown = Math.min(total, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(rawContent, budget, total, shown, 0);

  // Step 5: Build hints
  const hints = buildHints(assessment, params, degraded);

  return { content: trimmed, hints, pagination };
};
