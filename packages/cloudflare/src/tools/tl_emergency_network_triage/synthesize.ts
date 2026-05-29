import type {
  UnifiedTunnel,
  RouteEntry,
  RouteDependency,
  DnsRule,
  IpamPrefix,
  AddressMap,
  BlastRadius,
} from "./types.js";
import type {
  IpsecTunnelRaw,
  GreTunnelRaw,
  RouteRaw,
  PrefixRaw,
  AddressMapRaw,
} from "./fetchers.js";

// ─── Transform helpers ────────────────────────────────────────────

export function mergeUnifiedTunnels(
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

export function filterAffectedTunnels(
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

export function extractRoutes(rawRoutes: RouteRaw[]): RouteEntry[] {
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

export function buildRouteDependencies(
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

export function extractDnsRules(raw: unknown): DnsRule[] {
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

export function filterIpamPrefixes(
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

export function extractAddressMaps(rawMaps: AddressMapRaw[]): AddressMap[] {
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

export function computeBlastRadius(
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
