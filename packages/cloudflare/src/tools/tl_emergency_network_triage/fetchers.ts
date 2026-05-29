import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import type { EmergencyNetworkTriageParams } from "./types.js";

// ─── Raw API response interfaces ─────────────────────────────────

export interface IpsecTunnelRaw {
  id: string;
  name: string;
  description?: string;
  cloudflare_endpoint: string;
  customer_endpoint: string;
  health_check?: { enabled?: boolean; type?: string; rate?: string; direction?: string };
}

export interface GreTunnelRaw {
  id: string;
  name: string;
  description?: string;
  cloudflare_gre_endpoint: string;
  customer_gre_endpoint: string;
  health_check?: { enabled?: boolean; type?: string; rate?: string; direction?: string };
}

export interface RouteRaw {
  id: string;
  prefix: string;
  nexthop: string;
  priority: number;
  description?: string;
  region?: { id?: string; code?: string } | null;
  scope?: { colo_regions?: string[]; colo_names?: string[] } | null;
  weight: number;
}

export interface PrefixRaw {
  id: string;
  cidr: string;
  description?: string;
  advertised: boolean;
  on_demand_enabled: boolean;
  on_demand_locked: boolean;
  advertised_modified_at?: string;
}

export interface AddressMapRaw {
  id: string;
  description?: string;
  default_sni?: string;
  enabled: boolean;
  ips?: { ip: string; created_at: string }[];
  memberships?: { identifier: string; kind: string; can_delete: boolean; created_at: string }[];
}

// ─── Fetch helpers ────────────────────────────────────────────────

export async function fetchIpsecTunnels(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ ipsec_tunnels?: IpsecTunnelRaw[] }>> {
  return ctx.provider.get<{ ipsec_tunnels?: IpsecTunnelRaw[] }>(`/accounts/${params.account_id}/magic/ipsec_tunnels`);
}

export async function fetchGreTunnels(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ gre_tunnels?: GreTunnelRaw[] }>> {
  return ctx.provider.get<{ gre_tunnels?: GreTunnelRaw[] }>(`/accounts/${params.account_id}/magic/gre_tunnels`);
}

export async function fetchRoutes(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<{ routes?: RouteRaw[] }>> {
  return ctx.provider.get<{ routes?: RouteRaw[] }>(`/accounts/${params.account_id}/magic/routes`);
}

export async function fetchDnsRules(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<unknown>> {
  return ctx.provider.get<unknown>(
    `/accounts/${params.account_id}/magic/advanced_dns_protection/configs/dns_protection/rules`,
  );
}

export async function fetchPrefixes(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<PrefixRaw[]>> {
  return ctx.provider.get<PrefixRaw[]>(`/accounts/${params.account_id}/addressing/prefixes`);
}

export async function fetchAddressMaps(
  ctx: ToolContext<CloudflareClient>,
  params: EmergencyNetworkTriageParams,
): Promise<CloudflareResponse<AddressMapRaw[]>> {
  return ctx.provider.get<AddressMapRaw[]>(`/accounts/${params.account_id}/addressing/address_maps`);
}
