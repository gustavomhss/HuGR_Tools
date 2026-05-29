import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { EmergencyNetworkTriageInput } from "./schema.js";
import type {
  EmergencyNetworkTriageParams,
  UnifiedTunnel,
  RouteEntry,
  RouteDependency,
  DnsRule,
  IpamPrefix,
  AddressMap,
  BlastRadius,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Raw API response interfaces ─────────────────────────────────

interface IpsecTunnelRaw {
  id: string;
  name: string;
  description?: string;
  cloudflare_endpoint: string;
  customer_endpoint: string;
  health_check?: { enabled?: boolean; type?: string; rate?: string; direction?: string };
}

interface GreTunnelRaw {
  id: string;
  name: string;
  description?: string;
  cloudflare_gre_endpoint: string;
  customer_gre_endpoint: string;
  health_check?: { enabled?: boolean; type?: string; rate?: string; direction?: string };
}

interface RouteRaw {
  id: string;
  prefix: string;
  nexthop: string;
  priority: number;
  description?: string;
  region?: { id?: string; code?: string } | null;
  scope?: { colo_regions?: string[]; colo_names?: string[] } | null;
  weight: number;
}

interface PrefixRaw {
  id: string;
  cidr: string;
  description?: string;
  advertised: boolean;
  on_demand_enabled: boolean;
  on_demand_locked: boolean;
  advertised_modified_at?: string;
}

interface AddressMapRaw {
  id: string;
  description?: string;
  default_sni?: string;
  enabled: boolean;
  ips?: { ip: string; created_at: string }[];
  memberships?: { identifier: string; kind: string; can_delete: boolean; created_at: string }[];
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchIpsecTunnels(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ ipsec_tunnels?: IpsecTunnelRaw[] }>> {
  return ctx.provider.get<{ ipsec_tunnels?: IpsecTunnelRaw[] }>(`/accounts/${params.account_id}/magic/ipsec_tunnels`);
}

async function fetchGreTunnels(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ gre_tunnels?: GreTunnelRaw[] }>> {
  return ctx.provider.get<{ gre_tunnels?: GreTunnelRaw[] }>(`/accounts/${params.account_id}/magic/gre_tunnels`);
}

async function fetchRoutes(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ routes?: RouteRaw[] }>> {
  return ctx.provider.get<{ routes?: RouteRaw[] }>(`/accounts/${params.account_id}/magic/routes`);
}

async function fetchDnsRules(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<unknown>> {
  return ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/magic/advanced_dns_protection/configs/dns_protection/rules`,
  );
}

async function fetchPrefixes(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<PrefixRaw[]>> {
  return ctx.provider.get<PrefixRaw[]>(`/accounts/${params.account_id}/addressing/prefixes`);
}

async function fetchAddressMaps(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<AddressMapRaw[]>> {
  return ctx.provider.get<AddressMapRaw[]>(`/accounts/${params.account_id}/addressing/address_maps`);
}

// ─── Transform helpers ────────────────────────────────────────────

function mergeUnifiedTunnels(
  ipsecTunnels: IpsecTunnelRaw[],
  greTunnels: GreTunnelRaw[],
): UnifiedTunnel[] {
  const ipsec: UnifiedTunnel[] = ipsecTunnels.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description ?? "",
    type: "ipsec",
    cloudflare_endpoint: t.cloudflare_endpoint,
    customer_endpoint: t.customer_endpoint,
    health_check_enabled: t.health_check?.enabled ?? false,
    health_check_type: t.health_check?.type ?? "",
    health_check_rate: t.health_check?.rate ?? "",
  }));
  const gre: UnifiedTunnel[] = greTunnels.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description ?? "",
    type: "gre",
    cloudflare_endpoint: t.cloudflare_gre_endpoint,
    customer_endpoint: t.customer_gre_endpoint,
    health_check_enabled: t.health_check?.enabled ?? false,
    health_check_type: t.health_check?.type ?? "",
    health_check_rate: t.health_check?.rate ?? "",
  }));
  return [...ipsec, ...gre];
}

function filterAffectedTunnels(
  unified: UnifiedTunnel[],
  tunnelId: string | null | undefined,
): UnifiedTunnel[] {
  if (tunnelId) {
    const lower = tunnelId.toLowerCase();
    return unified.filter(
      (t) => t.id === tunnelId || t.name.toLowerCase().includes(lower),
    );
  }
  return unified
    .filter((t) => t.health_check_enabled === false)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractRoutes(rawRoutes: RouteRaw[]): RouteEntry[] {
  return (rawRoutes ?? []).map((r) => ({
    id: r.id,
    prefix: r.prefix,
    nexthop: r.nexthop,
    priority: r.priority,
    description: r.description ?? "",
    region_code: r.region?.code ?? null,
    colo_names: r.scope?.colo_names ?? [],
    weight: r.weight,
  }));
}

function buildRouteDependencies(
  affectedTunnels: UnifiedTunnel[],
  allRoutes: RouteEntry[],
): RouteDependency[] {
  return affectedTunnels
    .map((tunnel) => ({
      tunnel_id: tunnel.id,
      tunnel_name: tunnel.name,
      tunnel_type: tunnel.type,
      dependent_routes: allRoutes.filter(
        (r) =>
          r.nexthop === tunnel.customer_endpoint ||
          r.nexthop === tunnel.cloudflare_endpoint,
      ),
    }))
    .sort((a, b) => b.dependent_routes.length - a.dependent_routes.length);
}

function extractDnsRules(raw: unknown): DnsRule[] {
  let items: DnsRule[] = [];
  if (Array.isArray(raw)) {
    items = (raw as Record<string, unknown>[]).map((rule) => ({
      id: String(rule.id ?? ""),
      prefix: String(rule.prefix ?? ""),
      name: String(rule.name ?? ""),
      mode: String(rule.mode ?? ""),
      rate: Number(rule.rate ?? 0),
      rate_exceed_action: String(rule.rate_exceed_action ?? ""),
    }));
  } else if (raw && typeof raw === "object") {
    const r = (raw as Record<string, unknown>).result;
    if (Array.isArray(r)) {
      items = (r as Record<string, unknown>[]).map((rule) => ({
        id: String(rule.id ?? ""),
        prefix: String(rule.prefix ?? ""),
        name: String(rule.name ?? ""),
        mode: String(rule.mode ?? ""),
        rate: Number(rule.rate ?? 0),
        rate_exceed_action: String(rule.rate_exceed_action ?? ""),
      }));
    }
  }
  return items.sort((a, b) => a.prefix.localeCompare(b.prefix));
}

function filterIpamPrefixes(
  rawPrefixes: PrefixRaw[],
  prefixCidr: string | null | undefined,
): IpamPrefix[] {
  let items: IpamPrefix[] = (rawPrefixes ?? []).map((p) => ({
    id: p.id,
    cidr: p.cidr,
    description: p.description ?? "",
    advertised: p.advertised,
    on_demand_enabled: p.on_demand_enabled,
    on_demand_locked: p.on_demand_locked,
    advertised_modified_at: p.advertised_modified_at ?? "",
  }));
  if (prefixCidr) {
    const exact = items.filter((p) => p.cidr === prefixCidr);
    if (exact.length > 0) {
      items = exact;
    } else {
      const networkPart = prefixCidr.split("/")[0];
      items = items.filter((p) => p.cidr.includes(networkPart ?? ""));
    }
  }
  return items.sort((a, b) =>
    b.advertised === a.advertised ? a.cidr.localeCompare(b.cidr) : b.advertised ? 1 : -1,
  );
}

function extractAddressMaps(rawMaps: AddressMapRaw[]): AddressMap[] {
  return (rawMaps ?? [])
    .map((m) => ({
      id: m.id,
      description: m.description ?? "",
      default_sni: m.default_sni ?? "",
      enabled: m.enabled,
      ip_count: m.ips?.length ?? 0,
      membership_count: m.memberships?.length ?? 0,
      zone_memberships:
        m.memberships?.filter((mb) => mb.kind === "zone").map((mb) => mb.identifier) ?? [],
    }))
    .sort((a, b) =>
      b.enabled === a.enabled ? a.id.localeCompare(b.id) : b.enabled ? 1 : -1,
    );
}

function computeBlastRadius(
  affectedTunnels: UnifiedTunnel[],
  unifiedTunnels: UnifiedTunnel[],
  routeDeps: RouteDependency[],
  ipamPrefixes: IpamPrefix[],
  addressMaps: AddressMap[],
  dnsRules: DnsRule[],
): BlastRadius {
  const tunnelCount = affectedTunnels.length;
  const affectedRouteCount = routeDeps.reduce((sum, r) => sum + r.dependent_routes.length, 0);
  const unadvertisedPrefixCount = ipamPrefixes.filter((p) => p.advertised === false).length;
  let escalationLevel: string;
  if (tunnelCount > 0 && affectedRouteCount > 5) {
    escalationLevel = "CRITICAL";
  } else if (tunnelCount > 0 && affectedRouteCount > 0) {
    escalationLevel = "HIGH";
  } else if (tunnelCount > 0) {
    escalationLevel = "MEDIUM";
  } else if (unadvertisedPrefixCount > 0) {
    escalationLevel = "HIGH";
  } else {
    escalationLevel = "LOW";
  }
  return {
    tunnel_count: tunnelCount,
    total_tunnel_count: unifiedTunnels.length,
    affected_route_count: affectedRouteCount,
    unadvertised_prefix_count: unadvertisedPrefixCount,
    total_prefix_count: ipamPrefixes.length,
    address_map_count: addressMaps.length,
    dns_rule_count: dnsRules.length,
    escalation_level: escalationLevel,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatTunnelHealthSection(tunnels: UnifiedTunnel[]): string {
  if (tunnels.length === 0) return "## Tunnel Health Summary\nNo tunnels found.\n";
  const rows: Record<string, string>[] = tunnels.map((t) => ({
    "Name": t.name,
    "Type": t.type,
    "Status": t.health_check_enabled ? "Monitored" : "Unmonitored",
    "HealthCheck": t.health_check_rate,
    "HealthCheckType": t.health_check_type,
    "CustomerEndpoint": t.customer_endpoint,
    "CloudflareEndpoint": t.cloudflare_endpoint,
  }));
  const csv = formatCSV(
    ["Name", "Type", "Status", "HealthCheck", "HealthCheckType", "CustomerEndpoint", "CloudflareEndpoint"],
    rows,
  );
  return `## Tunnel Health Summary\n${csv}\n`;
}

function formatRouteDepsSection(routeDeps: RouteDependency[]): string {
  const rows: Record<string, string>[] = [];
  for (const dep of routeDeps) {
    if (dep.dependent_routes.length === 0) {
      rows.push({ "TunnelName": dep.tunnel_name, "TunnelType": dep.tunnel_type, "RoutePrefix": "", "Nexthop": "", "Priority": "", "Region": "" });
    } else {
      for (const route of dep.dependent_routes) {
        rows.push({
          "TunnelName": dep.tunnel_name,
          "TunnelType": dep.tunnel_type,
          "RoutePrefix": route.prefix,
          "Nexthop": route.nexthop,
          "Priority": String(route.priority),
          "Region": route.region_code ?? "",
        });
      }
    }
  }
  if (rows.length === 0) {
    return "## Affected Tunnels & Route Dependencies\nNo affected tunnels or route dependencies.\n";
  }
  const csv = formatCSV(["TunnelName", "TunnelType", "RoutePrefix", "Nexthop", "Priority", "Region"], rows);
  return `## Affected Tunnels & Route Dependencies\n${csv}\n`;
}

function formatDnsRulesSection(dnsRules: DnsRule[], degraded: boolean): string {
  if (degraded) return "## DNS Protection Rules\nData unavailable (API error).\n";
  if (dnsRules.length === 0) return "## DNS Protection Rules\nNo DNS protection rules configured.\n";
  const rows: Record<string, string>[] = dnsRules.map((r) => ({
    "Prefix": r.prefix,
    "Name": r.name,
    "Mode": r.mode,
    "Rate": String(r.rate),
    "RateExceedAction": r.rate_exceed_action,
  }));
  const csv = formatCSV(
    ["Prefix", "Name", "Mode", "Rate", "RateExceedAction"],
    rows,
  );
  return `## DNS Protection Rules\n${csv}\n`;
}

function formatIpamSection(ipamPrefixes: IpamPrefix[]): string {
  if (ipamPrefixes.length === 0) return "## IPAM Prefix Status\nNo IPAM prefixes found.\n";
  const rows: Record<string, string>[] = ipamPrefixes.map((p) => ({
    "CIDR": p.cidr,
    "Advertised": String(p.advertised),
    "OnDemandEnabled": String(p.on_demand_enabled),
    "OnDemandLocked": String(p.on_demand_locked),
    "Description": p.description,
  }));
  const csv = formatCSV(
    ["CIDR", "Advertised", "OnDemandEnabled", "OnDemandLocked", "Description"],
    rows,
  );
  return `## IPAM Prefix Status\n${csv}\n`;
}

function formatAddressMapsSection(addressMaps: AddressMap[], degraded: boolean): string {
  if (degraded) return "## Address Map Impact\nData unavailable (API error).\n";
  if (addressMaps.length === 0) return "## Address Map Impact\nNo address maps found.\n";
  const rows: Record<string, string>[] = addressMaps.map((m) => ({
    "ID": m.id,
    "DefaultSNI": m.default_sni,
    "Enabled": String(m.enabled),
    "IPCount": String(m.ip_count),
    "MembershipCount": String(m.membership_count),
  }));
  const csv = formatCSV(
    ["ID", "DefaultSNI", "Enabled", "IPCount", "MembershipCount"],
    rows,
  );
  return `## Address Map Impact\n${csv}\n`;
}

function formatBlastRadiusSection(br: BlastRadius): string {
  return [
    "## Blast Radius & Escalation",
    `EscalationLevel: ${br.escalation_level}`,
    `AffectedTunnels: ${br.tunnel_count} / ${br.total_tunnel_count} total`,
    `AffectedRoutes: ${br.affected_route_count}`,
    `UnadvertisedPrefixes: ${br.unadvertised_prefix_count} / ${br.total_prefix_count} total`,
    `AddressMaps: ${br.address_map_count}`,
    `DNSRules: ${br.dns_rule_count}`,
  ].join("\n") + "\n";
}

function buildHints(
  blastRadius: BlastRadius,
  affectedTunnels: UnifiedTunnel[],
  alertType: string,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "IPsec tunnels use IKE key exchange for encryption; GRE tunnels provide encapsulation only with no built-in encryption.",
    "Tunnel health_check.enabled=false means no active liveness probing — tunnel state is unknown without external verification.",
    "DNS protection rule modes control rate-limiting behavior for matching prefixes; rate is in packets per second.",
    "BGP advertisement changes via on_demand can take 3-5 minutes to propagate — external BGP looking glasses required to confirm route visibility.",
    "address_maps link IPs and zones to Cloudflare's anycast network; disabling an address map removes IP routing for all associated zones.",
    "Static routes define the nexthop for Magic Transit traffic — routes pointing to a failed tunnel endpoint will blackhole traffic.",
  ];
  if (blastRadius.escalation_level === "CRITICAL") {
    hints.push(`${blastRadius.tunnel_count} tunnel(s) affected with ${blastRadius.affected_route_count} dependent routes blackholing traffic — immediate escalation required.`);
  }
  if (blastRadius.escalation_level === "HIGH" && blastRadius.tunnel_count > 0) {
    hints.push(`${blastRadius.tunnel_count} tunnel(s) affected with route dependencies — verify failover paths and check if redundant tunnels are healthy.`);
  }
  if (blastRadius.unadvertised_prefix_count > 0) {
    hints.push(`${blastRadius.unadvertised_prefix_count} prefix(es) not currently advertised via BGP — confirm whether withdrawal was intentional or caused by the incident.`);
  }
  if (blastRadius.dns_rule_count === 0 && alertType === "ddos_false_positive") {
    hints.push("No DNS protection rules configured — DDoS false positive scenario unlikely; investigate tunnel configuration or upstream BGP routing instead.");
  }
  if (affectedTunnels.some((t) => t.health_check_enabled === false)) {
    hints.push("One or more affected tunnels have health checks disabled — liveness cannot be confirmed via API; physical path verification required.");
  }
  if (blastRadius.address_map_count > 0 && blastRadius.unadvertised_prefix_count > 0) {
    hints.push(`${blastRadius.address_map_count} address map(s) may lose IP reachability if unadvertised prefixes are not restored — assess zone membership impact before remediation.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

void EmergencyNetworkTriageInput;

export const emergencyNetworkTriageHandler = async (
  params: EmergencyNetworkTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch all data in parallel
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchIpsecTunnels(ctx, params),
    fetchGreTunnels(ctx, params),
    fetchRoutes(ctx, params),
    fetchDnsRules(ctx, params),
    fetchPrefixes(ctx, params),
    fetchAddressMaps(ctx, params),
  ]);

  if (r1.status === "rejected") {
    throw noDataError("MagicTransit", `account ${params.account_id}`);
  }

  const degraded: string[] = [];
  const ipsecTunnels = r1.value.result?.ipsec_tunnels ?? [];
  const greTunnels = r2.status === "fulfilled" ? (r2.value.result?.gre_tunnels ?? []) : [];
  if (r2.status === "rejected") degraded.push("GRETunnels");
  const rawRoutes = r3.status === "fulfilled" ? (r3.value.result?.routes ?? []) : [];
  if (r3.status === "rejected") degraded.push("Routes");
  const dnsRulesDegraded = r4.status === "rejected";
  if (dnsRulesDegraded) degraded.push("DNSRules");
  const rawPrefixes = r5.status === "fulfilled" ? (r5.value.result ?? []) : [];
  if (r5.status === "rejected") degraded.push("Prefixes");
  const addressMapsDegraded = r6.status === "rejected";
  if (addressMapsDegraded) degraded.push("AddressMaps");

  // Step 2: Transform (t1-t9)
  const unifiedTunnels = mergeUnifiedTunnels(ipsecTunnels, greTunnels);
  const affectedTunnels = filterAffectedTunnels(unifiedTunnels, params.tunnel_id);
  const allRoutes = extractRoutes(rawRoutes);
  const routeDependencies = buildRouteDependencies(affectedTunnels, allRoutes);
  const dnsRules = dnsRulesDegraded ? [] : extractDnsRules(r4.status === "fulfilled" ? r4.value.result : null);
  const ipamPrefixes = filterIpamPrefixes(rawPrefixes, params.prefix_cidr);
  const rawMaps = r6.status === "fulfilled" ? (r6.value.result ?? []) : [];
  const addressMaps = extractAddressMaps(rawMaps);
  const blastRadius = computeBlastRadius(affectedTunnels, unifiedTunnels, routeDependencies, ipamPrefixes, addressMaps, dnsRules);

  // Step 3: Format output
  const budget = getTokenBudget("concise");
  const maxTunnels = getMaxResults("concise");
  const alertType = params.alert_type ?? "unspecified";
  const contextLine = `Triage for account ${params.account_id} | Alert: ${alertType} | Tunnels: ${blastRadius.tunnel_count}/${blastRadius.total_tunnel_count} affected | Routes at risk: ${blastRadius.affected_route_count} | Unadvertised prefixes: ${blastRadius.unadvertised_prefix_count} | Escalation: ${blastRadius.escalation_level}`;
  const content = [
    contextLine,
    "",
    formatTunnelHealthSection(unifiedTunnels.slice(0, maxTunnels)),
    formatRouteDepsSection(routeDependencies),
    formatDnsRulesSection(dnsRules, dnsRulesDegraded),
    formatIpamSection(ipamPrefixes),
    formatAddressMapsSection(addressMaps, addressMapsDegraded),
    formatBlastRadiusSection(blastRadius),
  ].join("\n");

  const total = unifiedTunnels.length;
  const shown = Math.min(total, maxTunnels);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 4: Hints
  const hints = buildHints(blastRadius, affectedTunnels, alertType, degraded);

  return { content: trimmed, hints, pagination };
};
