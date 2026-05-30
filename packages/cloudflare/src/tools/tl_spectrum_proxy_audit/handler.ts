import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  SpectrumProxyAuditParams,
  RawSpectrumApp,
  ParsedApp,
  ZoneInfo,
  ReferenceConfig,
  AnalyticsSummary,
  ConflictReport,
  ZoneResponse,
  SpectrumAppsListResponse,
  SpectrumAppDetailResponse,
  AnalyticsResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<ZoneResponse> {
  return (await ctx.provider.get<ZoneResponse["result"]>(`/zones/${zoneId}`)) as unknown as ZoneResponse;
}

async function fetchSpectrumApps(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<SpectrumAppsListResponse> {
  return (await ctx.provider.get<SpectrumAppsListResponse["result"]>(`/zones/${zoneId}/spectrum/apps`)) as unknown as SpectrumAppsListResponse;
}

async function fetchReferenceApp(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  appId: string,
): Promise<SpectrumAppDetailResponse> {
  return (await ctx.provider.get<SpectrumAppDetailResponse["result"]>(`/zones/${zoneId}/spectrum/apps/${appId}`)) as unknown as SpectrumAppDetailResponse;
}

async function fetchAnalytics(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<AnalyticsResponse> {
  return (await ctx.provider.get<AnalyticsResponse["result"]>(
    `/zones/${zoneId}/spectrum/analytics/aggregate/current`,
  )) as unknown as AnalyticsResponse;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeZoneInfo(data: ZoneResponse): ZoneInfo {
  const plan = data.result.plan;
  const spectrumSupported =
    plan.legacy_id === "enterprise" ||
    plan.legacy_id === "ent_spectrum" ||
    plan.name.toLowerCase().includes("spectrum") ||
    plan.name.toLowerCase().includes("enterprise");
  return {
    id: data.result.id,
    name: data.result.name,
    status: data.result.status,
    plan_id: plan.id,
    plan_name: plan.name,
    plan_legacy_id: plan.legacy_id,
    spectrum_supported: spectrumSupported,
  };
}

function parseApp(app: RawSpectrumApp): ParsedApp {
  const parts = app.protocol.split("/");
  return {
    ...app,
    parsed_proto: parts[0] ?? "",
    parsed_port: parseInt(parts[1] ?? "0", 10),
  };
}

function computeConflictReport(
  apps: ParsedApp[],
  params: SpectrumProxyAuditParams,
): ConflictReport {
  const targetPortNumbers = params.target_ports.map(Number);
  const conflictingApps = apps.filter(
    (app) =>
      app.parsed_proto === params.protocol && targetPortNumbers.includes(app.parsed_port),
  );
  const portsInUse = apps.map((a) => a.parsed_port).sort((a, b) => a - b);
  return {
    conflicting_apps: conflictingApps,
    conflicting_apps_count: conflictingApps.length,
    ports_in_use: portsInUse,
    existing_apps_count: apps.length,
  };
}

function extractReferenceConfig(app: RawSpectrumApp): ReferenceConfig {
  return {
    id: app.id,
    protocol: app.protocol,
    dns_name: app.dns.name,
    dns_type: app.dns.type,
    origin_direct: app.origin_direct.join(", "),
    origin_port: app.origin_port,
    tls: app.tls,
    ip_firewall: String(app.ip_firewall),
    proxy_protocol: app.proxy_protocol,
    traffic_type: app.traffic_type,
  };
}

function extractAnalyticsSummary(data: AnalyticsResponse | null): AnalyticsSummary | null {
  if (!data || !data.result || data.result.length === 0) return null;
  const r = data.result[0]!;
  return {
    bytes_ingress: r.bytes_ingress,
    bytes_egress: r.bytes_egress,
    client_count: r.client_count,
    connections: r.connections,
    minutes_elapsed: r.minutes_elapsed,
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function buildZoneReadinessSection(info: ZoneInfo): string {
  return [
    "## Zone Spectrum Readiness",
    `Zone: ${info.name} (${info.id})`,
    `Status: ${info.status}`,
    `Plan: ${info.plan_name} (${info.plan_legacy_id})`,
    `Plan ID: ${info.plan_id}`,
    `Spectrum Supported: ${info.spectrum_supported}`,
  ].join("\n");
}

function buildConflictSection(
  report: ConflictReport,
  params: SpectrumProxyAuditParams,
): string {
  const header = "## Port Conflict Analysis";
  const portsStr = params.target_ports.join(", ");
  if (report.conflicting_apps.length === 0) {
    return `${header}\nNo port conflicts detected for ${params.protocol} on ports: ${portsStr}`;
  }
  const rows: Record<string, string>[] = report.conflicting_apps.map((app) => ({
    "App ID": app.id,
    "Protocol": app.parsed_proto,
    "Edge Port": String(app.parsed_port),
    "DNS Name": app.dns.name,
    "Origin Port": String(app.origin_port),
    "TLS": app.tls,
    "Conflict": "YES",
  }));
  const csv = formatCSV(
    ["App ID", "Protocol", "Edge Port", "DNS Name", "Origin Port", "TLS", "Conflict"],
    rows,
  );
  return `${header}\n${csv}`;
}

function buildAppsSection(apps: ParsedApp[]): string {
  const header = "## All Existing Spectrum Applications";
  if (apps.length === 0) return `${header}\nNo Spectrum applications found on this zone.`;
  const rows: Record<string, string>[] = apps.map((app) => ({
    "App ID": app.id,
    "Protocol": app.parsed_proto,
    "Edge Port": String(app.parsed_port),
    "DNS Name": app.dns.name,
    "Origin Port": String(app.origin_port),
    "TLS": app.tls,
    "IP Firewall": String(app.ip_firewall),
    "Traffic Type": app.traffic_type,
  }));
  const csv = formatCSV(
    ["App ID", "Protocol", "Edge Port", "DNS Name", "Origin Port", "TLS", "IP Firewall", "Traffic Type"],
    rows,
  );
  return `${header}\n${csv}`;
}

function buildReferenceSection(config: ReferenceConfig | null): string {
  const header = "## Reference Application Configuration";
  if (!config) return `${header}\nNot available.`;
  return [
    header,
    `App ID: ${config.id}`,
    `Protocol: ${config.protocol}`,
    `DNS Name: ${config.dns_name} (${config.dns_type})`,
    `Origin Endpoints: ${config.origin_direct}`,
    `Origin Port: ${config.origin_port}`,
    `TLS: ${config.tls}`,
    `IP Firewall: ${config.ip_firewall}`,
    `Proxy Protocol: ${config.proxy_protocol}`,
    `Traffic Type: ${config.traffic_type}`,
  ].join("\n");
}

function buildAnalyticsSection(summary: AnalyticsSummary | null): string {
  const header = "## Aggregate Traffic Analytics";
  if (!summary) return `${header}\nNot available.`;
  return [
    header,
    `Bytes Ingress: ${summary.bytes_ingress}`,
    `Bytes Egress: ${summary.bytes_egress}`,
    `Active Clients: ${summary.client_count}`,
    `Connections: ${summary.connections}`,
    `Minutes Elapsed: ${summary.minutes_elapsed}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const spectrumProxyAuditHandler = async (
  params: SpectrumProxyAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch c1, c2, c4 in parallel — c3 depends on c2
  const [zoneResult, appsResult, analyticsResult] = await Promise.allSettled([
    fetchZone(ctx, params.zone_id),
    fetchSpectrumApps(ctx, params.zone_id),
    fetchAnalytics(ctx, params.zone_id),
  ]);

  if (zoneResult.status === "rejected") throw zoneResult.reason;
  if (appsResult.status === "rejected") throw appsResult.reason;

  const zoneData = zoneResult.value;
  const appsData = appsResult.value;
  const analyticsRaw = analyticsResult.status === "fulfilled" ? analyticsResult.value : null;

  // c3: ENRICHMENT — depends on c2, skip if no apps and no reference_app_id provided
  const rawApps = (appsData.result ?? []) as RawSpectrumApp[];
  const refAppId = params.reference_app_id ?? (rawApps.length > 0 ? rawApps[0]!.id : null);
  let refAppData: SpectrumAppDetailResponse | null = null;
  if (refAppId) {
    try {
      refAppData = await fetchReferenceApp(ctx, params.zone_id, refAppId);
    } catch {
      refAppData = null;
    }
  }

  // Step 2: Transform
  const zoneInfo = computeZoneInfo(zoneData);
  const existingApps = rawApps.map(parseApp);
  const conflictReport = computeConflictReport(existingApps, params);
  const referenceConfig = refAppData?.result ? extractReferenceConfig(refAppData.result) : null;
  const analyticsSummary = extractAnalyticsSummary(analyticsRaw);

  // Step 3: Format output
  const maxResults = getMaxResults("concise");
  const shownApps = existingApps.slice(0, maxResults);

  const sections = [
    buildZoneReadinessSection(zoneInfo),
    buildConflictSection(conflictReport, params),
    buildAppsSection(shownApps),
    buildReferenceSection(referenceConfig),
    buildAnalyticsSection(analyticsSummary),
  ];

  const targetPortsStr = params.target_ports.join(", ");
  const contextLine =
    `Spectrum audit for zone ${params.zone_id}: ${existingApps.length} existing app(s), ` +
    `${conflictReport.conflicting_apps_count} port conflict(s) on ${params.protocol}/${targetPortsStr}`;
  const rawContent = `${contextLine}\n\n${sections.join("\n\n")}`;

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, existingApps.length, shownApps.length, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Spectrum requires an Enterprise plan or a Spectrum add-on. Check zone_info.plan.legacy_id for 'enterprise' or 'ent_spectrum' to confirm eligibility.",
    "Spectrum app protocol field format: '{protocol}/{port}' (e.g., 'tcp/22', 'udp/53'). The edge port is the publicly exposed port; origin_port is the backend destination port.",
    "A port conflict means an existing Spectrum app already claims that edge port and protocol combination — provisioning the same combination will fail or override the existing app.",
  ];

  if (conflictReport.conflicting_apps.length > 0) {
    const conflictedPorts = conflictReport.conflicting_apps.map((a) => a.parsed_port).join(", ");
    hints.push(
      `${conflictReport.conflicting_apps.length} port conflict(s) detected on ${params.protocol} — ` +
      `the following ports are already claimed: ${conflictedPorts}`,
    );
  }
  if (!zoneInfo.spectrum_supported) {
    hints.push(
      `Zone plan '${zoneInfo.plan_name}' may not include Spectrum — verify plan entitlements before provisioning a Spectrum application`,
    );
  }
  if (existingApps.length === 0) {
    hints.push(
      "No existing Spectrum apps found on this zone — clean slate for provisioning, no port conflicts possible",
    );
  }
  if (analyticsSummary === null) {
    hints.push(
      "Aggregate traffic analytics unavailable — zone may have no Spectrum traffic yet or the analytics endpoint returned an error",
    );
  }

  return { content: trimmed, hints, pagination };
};
