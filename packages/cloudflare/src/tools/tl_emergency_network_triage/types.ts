import type { EmergencyNetworkTriageParams } from "./schema.js";

export type { EmergencyNetworkTriageParams };

export interface UnifiedTunnel {
  id: string;
  name: string;
  description: string;
  type: string;
  cloudflare_endpoint: string;
  customer_endpoint: string;
  health_check_enabled: boolean;
  health_check_type: string;
  health_check_rate: string;
}

export interface RouteEntry {
  id: string;
  prefix: string;
  nexthop: string;
  priority: number;
  description: string;
  region_code: string | null;
  colo_names: string[];
  weight: number;
}

export interface RouteDependency {
  tunnel_id: string;
  tunnel_name: string;
  tunnel_type: string;
  dependent_routes: RouteEntry[];
}

export interface DnsRule {
  id: string;
  prefix: string;
  name: string;
  mode: string;
  rate: number;
  rate_exceed_action: string;
}

export interface IpamPrefix {
  id: string;
  cidr: string;
  description: string;
  advertised: boolean;
  on_demand_enabled: boolean;
  on_demand_locked: boolean;
  advertised_modified_at: string;
}

export interface AddressMap {
  id: string;
  description: string;
  default_sni: string;
  enabled: boolean;
  ip_count: number;
  membership_count: number;
  zone_memberships: string[];
}

export interface BlastRadius {
  tunnel_count: number;
  total_tunnel_count: number;
  affected_route_count: number;
  unadvertised_prefix_count: number;
  total_prefix_count: number;
  address_map_count: number;
  dns_rule_count: number;
  escalation_level: string;
}