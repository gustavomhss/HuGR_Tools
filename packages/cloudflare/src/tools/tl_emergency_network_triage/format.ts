import type {
  UnifiedTunnel,
  RouteDependency,
  DnsRule,
  IpamPrefix,
  AddressMap,
  BlastRadius,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

// ─── Format helpers ───────────────────────────────────────────────

export function formatTunnelHealthSection(tunnels: UnifiedTunnel[]): string {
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

export function formatRouteDepsSection(routeDeps: RouteDependency[]): string {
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

export function formatDnsRulesSection(dnsRules: DnsRule[], degraded: boolean): string {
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

export function formatIpamSection(ipamPrefixes: IpamPrefix[]): string {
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

export function formatAddressMapsSection(addressMaps: AddressMap[], degraded: boolean): string {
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

export function formatBlastRadiusSection(br: BlastRadius): string {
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

export function buildHints(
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
