import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import type { EmailForwardingVerificationParams } from "./types.js";

// ─── API response result types ───────────────────────────────────

export interface ZoneApiResult {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  plan: { name: string };
}

export interface EmailRoutingApiResult {
  enabled: boolean;
  status: string;
  name: string;
  created: string;
  modified: string;
}

export interface RoutingRuleItem {
  tag: string;
  name: string;
  priority: number;
  enabled: boolean;
  matchers: Array<{ type: string; field?: string; value?: string }>;
  actions: Array<{ type: string; value: string[] }>;
}

export interface CatchAllApiResult {
  tag: string;
  name: string;
  enabled: boolean;
  matchers: Array<{ type: string }>;
  actions: Array<{ type: string; value: string[] }>;
}

export interface DestinationAddressItem {
  id: string;
  email: string;
  verified: string | null;
  created: string;
  modified: string;
}

export interface DnsRecordItem {
  id: string;
  zone_id: string;
  type: string;
  name: string;
  content: string;
  proxied: boolean;
  ttl: number;
}

export interface EmailRoutingDnsItem {
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

export async function fetchZone(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<ZoneApiResult>> {
  return ctx.provider.get<ZoneApiResult>(`/zones/${zoneId}`);
}

export async function fetchEmailRouting(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingApiResult>> {
  return ctx.provider.get<EmailRoutingApiResult>(`/zones/${zoneId}/email/routing`);
}

export async function fetchRoutingRules(
  ctx: ToolContext<CloudflareClient>,
  params: EmailForwardingVerificationParams,
): Promise<CloudflareResponse<RoutingRuleItem[]>> {
  const queryParams: Record<string, string> = { per_page: "50" };
  if (!params.include_disabled_rules) {
    queryParams.enabled = "true";
  }
  return ctx.provider.get<RoutingRuleItem[]>(
    `/zones/${params.zone_id}/email/routing/rules`,
    queryParams,
  );
}

export async function fetchCatchAll(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<CatchAllApiResult | null>> {
  return ctx.provider.get<CatchAllApiResult | null>(
    `/zones/${zoneId}/email/routing/rules/catch_all`,
  );
}

export async function fetchDestinationAddresses(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DestinationAddressItem[]>> {
  return ctx.provider.get<DestinationAddressItem[]>(
    `/accounts/${accountId}/email/routing/addresses`,
    { per_page: "50" },
  );
}

export async function fetchDnsRecords(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<DnsRecordItem[]>> {
  return ctx.provider.get<DnsRecordItem[]>(
    `/zones/${zoneId}/dns_records`,
    { per_page: "100" },
  );
}

export async function fetchEmailRoutingDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingDnsItem[] | null>> {
  return ctx.provider.get<EmailRoutingDnsItem[] | null>(`/zones/${zoneId}/email/routing/dns`);
}
