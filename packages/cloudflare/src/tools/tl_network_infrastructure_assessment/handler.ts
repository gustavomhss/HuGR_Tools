import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { NetworkInfrastructureAssessmentInput } from "./schema.js";
import type {
  NetworkInfrastructureAssessmentParams,
  TunnelRecord,
  GatewayRuleItem,
  GatewayRulesData,
  DevicePolicyItem,
  TunnelInventoryItem,
  AssessmentReport,
  BranchOnboardingReport,
  TunnelFailoverReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void NetworkInfrastructureAssessmentInput;

// ─── Constants ───────────────────────────────────────────────────

const STATUS_PRIORITY: Record<string, number> = {
  healthy: 0,
  degraded: 1,
  inactive: 2,
  down: 3,
};

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTunnels(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<TunnelRecord[]>> {
  return ctx.provider.get<TunnelRecord[]>(`/accounts/${accountId}/cfd_tunnel`, {});
}

async function fetchTunnelDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  tunnelId: string,
): Promise<CloudflareResponse<TunnelRecord | null>> {
  return ctx.provider.get<TunnelRecord | null>(`/accounts/${accountId}/cfd_tunnel/${tunnelId}`, {});
}

async function fetchGatewayRules(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<Array<{
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  filters: string[];
  precedence: number;
  description: string;
}>>> {
  return ctx.provider.get(`/accounts/${accountId}/gateway/rules`, {});
}

async function fetchDevicePolicies(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<Array<{
  policy_id: string;
  name: string;
  match: string;
  precedence: number;
  enabled: boolean;
  default: boolean;
  description: string;
  service_mode_v2?: { mode: string; port: number };
  include?: Record<string, unknown>[];
  exclude?: Record<string, unknown>[];
}>>> {
  return ctx.provider.get(`/accounts/${accountId}/devices/policies`, {});
}

// ─── Extraction helpers ──────────────────────────────────────────

function extractTunnelInventory(response: CloudflareResponse<TunnelRecord[]>): TunnelInventoryItem[] {
  return (response.result ?? [])
    .filter((t) => t.deleted_at === null || t.deleted_at === undefined)
    .map((t) => ({
      id: t.id,
      name: t.name,
      status: t.status,
      tun_type: t.tun_type,
      connections_count: t.connections.length,
      active_connections: t.connections.filter((c) => !c.is_pending_reconnect).length,
      created_at: t.created_at,
      deleted_at: t.deleted_at ?? null,
    }));
}

function extractGatewayRules(response: CloudflareResponse<Array<{
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  filters: string[];
  precedence: number;
  description: string;
}>>): GatewayRulesData {
  const rules: GatewayRuleItem[] = (response.result ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    action: r.action,
    enabled: r.enabled,
    rule_type: r.filters[0] ?? "unknown",
    precedence: r.precedence,
    description: r.description,
  }));
  return {
    rules,
    byType: {
      dns: rules.filter((r) => r.rule_type === "dns"),
      http: rules.filter((r) => r.rule_type === "http"),
      l4: rules.filter((r) => r.rule_type === "l4"),
    },
    activeCount: rules.filter((r) => r.enabled).length,
    disabledCount: rules.filter((r) => !r.enabled).length,
  };
}

function emptyGatewayRules(): GatewayRulesData {
  return { rules: [], byType: { dns: [], http: [], l4: [] }, activeCount: 0, disabledCount: 0 };
}

function extractDevicePolicies(response: CloudflareResponse<Array<{
  policy_id: string;
  name: string;
  match: string;
  precedence: number;
  enabled: boolean;
  default: boolean;
  description: string;
  service_mode_v2?: { mode: string; port: number };
  include?: Record<string, unknown>[];
  exclude?: Record<string, unknown>[];
}>>): DevicePolicyItem[] {
  if (!response.result || response.result.length === 0) return [];
  return response.result
    .map((p) => ({
      policy_id: p.policy_id,
      name: p.name,
      match: p.match,
      precedence: p.precedence,
      enabled: p.enabled,
      is_default: p["default"],
    }))
    .sort((a, b) => a.precedence - b.precedence);
}

// ─── Sort helpers ─────────────────────────────────────────────────

function sortTunnelInventory(tunnels: TunnelInventoryItem[]): TunnelInventoryItem[] {
  return tunnels.slice().sort((a, b) => {
    const pa = STATUS_PRIORITY[a.status] ?? 4;
    const pb = STATUS_PRIORITY[b.status] ?? 4;
    if (pa !== pb) return pa - pb;
    return a.name.localeCompare(b.name);
  });
}

function sortGatewayRules(data: GatewayRulesData): GatewayRuleItem[] {
  const byPrec = (a: GatewayRuleItem, b: GatewayRuleItem) => a.precedence - b.precedence;
  return [
    ...data.byType.dns.slice().sort(byPrec),
    ...data.byType.http.slice().sort(byPrec),
    ...data.byType.l4.slice().sort(byPrec),
  ];
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeBranchOnboardingReport(
  tunnels: TunnelInventoryItem[],
  gatewayData: GatewayRulesData,
  params: NetworkInfrastructureAssessmentParams,
): BranchOnboardingReport {
  const total_tunnels = tunnels.length;
  const active_tunnels = tunnels.filter((t) => t.status === "healthy").length;
  const readiness_score = Math.round((active_tunnels / Math.max(1, total_tunnels)) * 100);
  return {
    mode: "branch_onboarding",
    active_tunnels,
    total_tunnels,
    readiness_score,
    gateway_coverage: {
      dns_rules: gatewayData.byType.dns.filter((r) => r.enabled).length,
      http_rules: gatewayData.byType.http.filter((r) => r.enabled).length,
      network_rules: gatewayData.byType.l4.filter((r) => r.enabled).length,
    },
    recommended_tunnel_count: active_tunnels >= 2 ? "sufficient" : "needs_expansion",
    ip_ranges_to_route: params.ip_ranges ?? [],
    location: params.branch_location ?? "unspecified",
  };
}

function computeTunnelFailoverReport(
  tunnels: TunnelInventoryItem[],
  tunnelDetail: TunnelRecord | null,
  params: NetworkInfrastructureAssessmentParams,
): TunnelFailoverReport {
  const targetId = params.tunnel_id ?? "";
  const target_tunnel = tunnels.find((t) => t.id === targetId) ?? null;
  const failover_candidates = tunnels.filter((t) => t.id !== targetId && t.status === "healthy");
  const redundancy_gap =
    failover_candidates.length === 0 ? "CRITICAL" : "ADEQUATE";
  const connection_details = tunnelDetail?.connections ?? [];
  return {
    mode: "tunnel_failover",
    target_tunnel,
    failover_candidates,
    redundancy_gap,
    connection_details,
    pending_reconnects: connection_details.filter((c) => c.is_pending_reconnect).length,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatSummarySection(report: AssessmentReport, params: NetworkInfrastructureAssessmentParams): string {
  const lines = ["## Assessment Summary", `Assessment Mode: ${params.assessment_mode}`];
  if (report.mode === "branch_onboarding") {
    if (report.location !== "unspecified") lines.push(`Branch Location: ${report.location}`);
    lines.push(`Readiness Score: ${report.readiness_score}%`);
    lines.push(`Active Tunnels: ${report.active_tunnels}`);
    lines.push(`Total Tunnels: ${report.total_tunnels}`);
    lines.push(`Tunnel Recommendation: ${report.recommended_tunnel_count}`);
    lines.push(`Gateway Coverage (DNS): ${report.gateway_coverage.dns_rules}`);
    lines.push(`Gateway Coverage (HTTP): ${report.gateway_coverage.http_rules}`);
    lines.push(`Gateway Coverage (Network/L4): ${report.gateway_coverage.network_rules}`);
    if (report.ip_ranges_to_route.length > 0) {
      lines.push(`IP Ranges: ${report.ip_ranges_to_route.join(", ")}`);
    }
  } else {
    lines.push(`Target Tunnel: ${report.target_tunnel?.id ?? "unknown"}`);
    lines.push(`Redundancy Gap: ${report.redundancy_gap}`);
    lines.push(`Failover Candidates: ${report.failover_candidates.length}`);
    lines.push(`Pending Reconnects: ${report.pending_reconnects}`);
  }
  return lines.join("\n");
}

function formatTunnelSection(tunnels: TunnelInventoryItem[]): string {
  const headers = ["Tunnel Name", "Status", "Active Connections", "Type", "Created At"];
  const rows: Record<string, string>[] = tunnels.map((t) => ({
    "Tunnel Name": t.name,
    "Status": t.status,
    "Active Connections": String(t.active_connections),
    "Type": t.tun_type,
    "Created At": t.created_at,
  }));
  const csv = formatCSV(headers, rows);
  return `## Tunnel Topology\n${csv}`;
}

function formatGatewaySection(rules: GatewayRuleItem[]): string {
  const headers = ["Rule Name", "Type", "Action", "Enabled", "Precedence"];
  const rows: Record<string, string>[] = rules.map((r) => ({
    "Rule Name": r.name,
    "Type": r.rule_type,
    "Action": r.action,
    "Enabled": String(r.enabled),
    "Precedence": String(r.precedence),
  }));
  const csv = formatCSV(headers, rows);
  return `## Gateway Filtering Rules\n${csv}`;
}

function formatDevicePolicySection(policies: DevicePolicyItem[]): string {
  const headers = ["Policy Name", "Match Expression", "Precedence", "Enabled", "Default"];
  const rows: Record<string, string>[] = policies.map((p) => ({
    "Policy Name": p.name,
    "Match Expression": p.match,
    "Precedence": String(p.precedence),
    "Enabled": String(p.enabled),
    "Default": String(p.is_default),
  }));
  const csv = formatCSV(headers, rows);
  return `## Device Policies\n${csv}`;
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(report: AssessmentReport, gatewayData: GatewayRulesData, degraded: string[]): string[] {
  const hints: string[] = [
    "Tunnel status values: 'healthy' = all connectors active, 'degraded' = some connectors active, 'inactive' = no active connectors, 'down' = connectors offline",
    "Gateway rule types: dns = DNS resolver filtering, http = HTTP/HTTPS proxy inspection, l4 = network-layer TCP/UDP filtering",
    "Device policy precedence is evaluated numerically in ascending order \u2014 lower numbers take priority",
  ];
  if (report.mode === "tunnel_failover") {
    if (report.redundancy_gap === "CRITICAL") {
      hints.push("No healthy failover tunnels found \u2014 single tunnel failure will cause complete connectivity loss for routed networks");
    }
    if (report.pending_reconnects > 0) {
      hints.push(`${report.pending_reconnects} tunnel connector(s) are in pending reconnect state \u2014 failover risk is elevated`);
    }
  }
  if (report.mode === "branch_onboarding") {
    if (report.readiness_score < 50) {
      hints.push(`Readiness score is ${report.readiness_score}% \u2014 fewer than half of tunnels are healthy, branch onboarding is not recommended until tunnel infrastructure is stabilized`);
    }
    if (report.recommended_tunnel_count === "needs_expansion") {
      hints.push("Only one active tunnel exists \u2014 consider provisioning a second tunnel for branch redundancy before onboarding");
    }
  }
  if (gatewayData.disabledCount > 0) {
    hints.push(`${gatewayData.disabledCount} gateway rules are currently disabled \u2014 review before branch onboarding to confirm intended coverage`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const networkInfrastructureAssessmentHandler = async (
  rawParams: NetworkInfrastructureAssessmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as NetworkInfrastructureAssessmentParams;

  // Step 1: Parallel fetch of c1, c3, c4
  const [r1, r3, r4] = await Promise.allSettled([
    fetchTunnels(ctx, params.account_id),
    fetchGatewayRules(ctx, params.account_id),
    fetchDevicePolicies(ctx, params.account_id),
  ]);

  // c1 is CRITICAL — raise on failure
  if (r1.status === "rejected") throw noDataError("CloudflareTunnel", "tunnel list fetch failed");

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("ZeroTrustGateway");
  if (r4.status === "rejected") degraded.push("Device");

  // Step 2: Conditional c2 fetch for tunnel_failover mode
  let tunnelDetail: TunnelRecord | null = null;
  if (params.assessment_mode === "tunnel_failover" && params.tunnel_id) {
    const [r2] = await Promise.allSettled([fetchTunnelDetail(ctx, params.account_id, params.tunnel_id)]);
    if (r2.status === "fulfilled") tunnelDetail = r2.value.result;
  }

  // Step 3: Extract and transform
  const tunnelInventory = extractTunnelInventory(r1.value);
  const gatewayData = r3.status === "fulfilled" ? extractGatewayRules(r3.value) : emptyGatewayRules();
  const devicePolicies = r4.status === "fulfilled" ? extractDevicePolicies(r4.value) : [];

  // Step 4: Sort
  const sortedTunnels = sortTunnelInventory(tunnelInventory);
  const sortedRules = sortGatewayRules(gatewayData);

  // Step 5: Compute assessment report
  const report: AssessmentReport =
    params.assessment_mode === "tunnel_failover"
      ? computeTunnelFailoverReport(sortedTunnels, tunnelDetail, params)
      : computeBranchOnboardingReport(sortedTunnels, gatewayData, params);

  // Step 6: Format output sections
  const summarySection = formatSummarySection(report, params);
  const tunnelSection = formatTunnelSection(sortedTunnels);
  const gatewaySection =
    r3.status === "fulfilled"
      ? formatGatewaySection(sortedRules)
      : "## Gateway Filtering Rules\n(data unavailable \u2014 API error)";
  const deviceSection =
    r4.status === "fulfilled"
      ? formatDevicePolicySection(devicePolicies)
      : "## Device Policies\n(data unavailable \u2014 API error)";

  const contextLine = `Network infrastructure assessment (${params.assessment_mode}) for account ${params.account_id}: ${tunnelInventory.length} tunnels, ${gatewayData.rules.length} gateway rules, ${devicePolicies.length} device policies`;
  const rawContent = [contextLine, "", summarySection, "", tunnelSection, "", gatewaySection, "", deviceSection].join("\n");

  // Step 7: Apply token budget
  const budget = getTokenBudget("concise", ctx.env);
  const totalRows = tunnelInventory.length + gatewayData.rules.length + devicePolicies.length;
  const maxResults = getMaxResults("concise");
  const shown = Math.min(maxResults, Math.max(totalRows, 1));
  const { content: trimmed, pagination } = enforceTokenBudget(rawContent, budget, totalRows, shown, 0);

  // Step 8: Build hints
  const hints = buildHints(report, gatewayData, degraded);

  return { content: trimmed, hints, pagination };
};
