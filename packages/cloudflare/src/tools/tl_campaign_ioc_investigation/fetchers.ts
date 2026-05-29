import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  CampaignEventData,
  IndicatorRecord,
  DomainIntelRecord,
  IpIntelRecord,
  AttackSurfaceIssue,
} from "./types.js";

// ─── Fetch helpers ───────────────────────────────────────────────

export async function fetchCampaignEvent(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  eventId: string,
): Promise<CampaignEventData> {
  const resp = await ctx.provider.get<CampaignEventData>(
    `/accounts/${accountId}/cloudforce-one/events/${eventId}`,
  );
  return resp.result;
}

export async function fetchCampaignIndicators(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<IndicatorRecord[]> {
  const resp = await ctx.provider.get<IndicatorRecord[]>(
    `/accounts/${accountId}/cloudforce-one/events/indicators`,
  );
  return resp.result ?? [];
}

export async function fetchDomainIntel(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domains: string[],
): Promise<DomainIntelRecord[]> {
  const queryParams: Record<string, string> = {};
  if (domains.length > 0) queryParams.domain = domains.join(",");
  const resp = await ctx.provider.get<DomainIntelRecord[]>(`/accounts/${accountId}/intel/domain`, queryParams);
  return resp.result ?? [];
}

export async function fetchIpIntel(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  ips: string[],
): Promise<IpIntelRecord[]> {
  const queryParams: Record<string, string> = {};
  if (ips.length > 0) queryParams.ipv4 = ips.join(",");
  const resp = await ctx.provider.get<IpIntelRecord[]>(`/accounts/${accountId}/intel/ip`, queryParams);
  return resp.result ?? [];
}

export async function fetchAttackSurfaceIssues(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<{ issues: AttackSurfaceIssue[]; total_count: number }> {
  const resp = await ctx.provider.get<{ issues: AttackSurfaceIssue[]; total_count: number }>(
    `/accounts/${accountId}/intel/attack-surface-report/issues`,
  );
  return resp.result;
}
