import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { AddressMapAuditInput } from "./schema.js";
import type {
  AddressMapAuditParams,
  AddressMapListItem,
  AddressMapDetailResponse,
  LeaseItem,
  PrefixItem,
  PrefixDelegationsResponse,
  EnrichedMap,
  PrefixWithDelegations,
  OrphanedIP,
  StaleZone,
  StaleDelegation,
  RemediationItem,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchAddressMaps(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AddressMapListItem[]>> {
  return ctx.provider.get<AddressMapListItem[]>(
    `/accounts/${accountId}/addressing/address_maps`,
    {},
  );
}

async function fetchAddressMapDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  mapId: string,
): Promise<AddressMapDetailResponse> {
  return (await ctx.provider.get<AddressMapDetailResponse["result"]>(
    `/accounts/${accountId}/addressing/address_maps/${mapId}`,
    {},
  )) as unknown as AddressMapDetailResponse;
}

async function fetchLeases(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<LeaseItem[]>> {
  return ctx.provider.get<LeaseItem[]>(
    `/accounts/${accountId}/addressing/leases`,
    {},
  );
}

async function fetchPrefixes(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PrefixItem[]>> {
  return ctx.provider.get<PrefixItem[]>(
    `/accounts/${accountId}/addressing/prefixes`,
    {},
  );
}

async function fetchPrefixDelegations(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  prefixId: string,
): Promise<CloudflareResponse<PrefixDelegationsResponse["result"]>> {
  return ctx.provider.get<PrefixDelegationsResponse["result"]>(
    `/accounts/${accountId}/addressing/prefixes/${prefixId}/delegations`,
    {},
  );
}

// ─── Fan-out helpers ─────────────────────────────────────────────

async function fetchAllAddressMapDetails(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  maps: AddressMapListItem[],
): Promise<AddressMapDetailResponse[]> {
  const results: AddressMapDetailResponse[] = [];
  for (const map of maps) {
    try {
      const detail = await fetchAddressMapDetail(ctx, accountId, map.id);
      results.push(detail);
    } catch {
      results.push({
        result: {
          id: map.id,
          description: map.description,
          enabled: map.enabled,
          routing: map.routing,
          can_delete: map.can_delete,
          can_modify_ips: map.can_modify_ips,
          ips: [],
          zones: [],
          memberships: [],
        },
        success: false,
        errors: [],
      });
    }
  }
  return results;
}

async function fetchAllPrefixDelegations(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  prefixes: PrefixItem[],
): Promise<PrefixDelegationsResponse[]> {
  const results: PrefixDelegationsResponse[] = [];
  for (const prefix of prefixes) {
    try {
      const resp = await fetchPrefixDelegations(ctx, accountId, prefix.id);
      results.push({ result: resp.result, success: resp.success, errors: resp.errors as unknown[], result_info: { count: resp.result?.length ?? 0 } });
    } catch {
      results.push({ result: [], success: false, errors: [], result_info: { count: 0 } });
    }
  }
  return results;
}

// ─── Transformation helpers ──────────────────────────────────────

function buildEnrichedMaps(
  mapList: AddressMapListItem[],
  detailResponses: AddressMapDetailResponse[],
  addressMapIds?: string[] | null,
): EnrichedMap[] {
  const enriched: EnrichedMap[] = mapList.map((map, i) => {
    const detail = detailResponses[i]?.result;
    return {
      id: map.id,
      description: map.description,
      enabled: map.enabled,
      routing: map.routing ?? "",
      can_delete: map.can_delete,
      can_modify_ips: map.can_modify_ips,
      ips: detail?.ips ?? [],
      zones: detail?.zones ?? [],
      memberships: detail?.memberships ?? [],
    };
  });
  if (!addressMapIds || addressMapIds.length === 0) return enriched;
  const filterSet = new Set(addressMapIds);
  return enriched.filter((m) => filterSet.has(m.id));
}

function buildPrefixesWithDelegations(
  prefixList: PrefixItem[],
  delegationResponses: PrefixDelegationsResponse[],
  prefixFilter?: string | null,
): PrefixWithDelegations[] {
  let result: PrefixWithDelegations[] = prefixList.map((prefix, i) => ({
    ...prefix,
    delegations: delegationResponses[i]?.result ?? [],
  }));
  if (prefixFilter) {
    const networkAddr = prefixFilter.split("/")[0];
    result = result.filter((p) => p.cidr.startsWith(networkAddr ?? ""));
  }
  return result;
}

function computeOrphanedIPs(enrichedMaps: EnrichedMap[], leases: LeaseItem[]): OrphanedIP[] {
  const leaseIPSet = new Set(leases.map((l) => l.ip));
  const result: OrphanedIP[] = [];
  for (const map of enrichedMaps) {
    for (const ipEntry of map.ips) {
      if (!leaseIPSet.has(ipEntry.ip)) {
        result.push({ address_map_id: map.id, map_description: map.description, ip: ipEntry.ip });
      }
    }
  }
  return result;
}

function computeStaleZones(enrichedMaps: EnrichedMap[]): StaleZone[] {
  const result: StaleZone[] = [];
  for (const map of enrichedMaps) {
    if (map.zones.length === 0) continue;
    if (map.ips.length === 0) {
      for (const zone of map.zones) {
        result.push({ address_map_id: map.id, map_description: map.description, zone_id: zone.zone_id, zone_name: zone.zone_name, reason: "MAP_HAS_NO_IPS" });
      }
    } else if (!map.enabled) {
      for (const zone of map.zones) {
        result.push({ address_map_id: map.id, map_description: map.description, zone_id: zone.zone_id, zone_name: zone.zone_name, reason: "MAP_DISABLED_WITH_ZONES" });
      }
    }
  }
  return result;
}

function ipToInt(ip: string): number {
  const p = ip.split(".");
  return ((parseInt(p[0] ?? "0", 10) << 24) | (parseInt(p[1] ?? "0", 10) << 16) | (parseInt(p[2] ?? "0", 10) << 8) | parseInt(p[3] ?? "0", 10)) >>> 0;
}

function isIpInCidr(ip: string, cidr: string): boolean {
  const slash = cidr.indexOf("/");
  const network = cidr.substring(0, slash);
  const prefixLen = parseInt(cidr.substring(slash + 1), 10);
  const mask = prefixLen === 0 ? 0 : ((~0 << (32 - prefixLen)) >>> 0);
  return (ipToInt(ip) & mask) === (ipToInt(network) & mask);
}

function computeStaleDelegations(
  enrichedMaps: EnrichedMap[],
  prefixesWithDelegations: PrefixWithDelegations[],
): StaleDelegation[] {
  if (prefixesWithDelegations.length === 0) return [];
  const allMapIPs = new Set<string>(enrichedMaps.flatMap((m) => m.ips.map((e) => e.ip)));
  const result: StaleDelegation[] = [];
  for (const prefix of prefixesWithDelegations) {
    for (const delegation of prefix.delegations) {
      const hasMatch = [...allMapIPs].some((ip) => isIpInCidr(ip, delegation.cidr));
      if (!hasMatch) {
        result.push({
          prefix_id: prefix.id,
          prefix_cidr: prefix.cidr,
          delegation_id: delegation.id,
          delegation_cidr: delegation.cidr,
          delegated_to_account: delegation.account_tag,
          created_at: delegation.created_at,
        });
      }
    }
  }
  return result;
}

function buildRemediationList(
  orphanedIPs: OrphanedIP[],
  staleZones: StaleZone[],
  staleDelegations: StaleDelegation[],
): RemediationItem[] {
  const orphanItems: RemediationItem[] = orphanedIPs.map((o) => ({
    type: "ORPHANED_IP",
    entity_id: o.address_map_id,
    detail: o.ip,
    context: o.map_description,
    recommendation: "Remove IP from address map or create an active lease for this IP",
  }));
  const zoneItems: RemediationItem[] = staleZones.map((z) => ({
    type: "STALE_ZONE",
    entity_id: z.address_map_id,
    detail: `${z.zone_name} (${z.zone_id})`,
    context: z.reason,
    recommendation: "Remove zone membership or assign IPs to the address map",
  }));
  const delegItems: RemediationItem[] = staleDelegations.map((d) => ({
    type: "STALE_DELEGATION",
    entity_id: d.prefix_id,
    detail: `${d.delegation_cidr} delegated to ${d.delegated_to_account}`,
    context: d.prefix_cidr,
    recommendation: "Assign delegation CIDR to an address map IP or reclaim the delegation",
  }));
  return [...orphanItems, ...zoneItems, ...delegItems];
}

function sortRemediationList(list: RemediationItem[]): RemediationItem[] {
  return [...list].sort((a, b) => {
    if (a.type !== b.type) return a.type < b.type ? -1 : 1;
    return a.entity_id < b.entity_id ? -1 : a.entity_id > b.entity_id ? 1 : 0;
  });
}

// ─── Output builder ──────────────────────────────────────────────

function buildOutputContent(
  enrichedMaps: EnrichedMap[],
  prefixCount: number,
  orphanedIPs: OrphanedIP[],
  staleZones: StaleZone[],
  staleDelegations: StaleDelegation[],
  sortedList: RemediationItem[],
): string {
  const contextLine = `Audited ${enrichedMaps.length} address maps across ${prefixCount} prefixes — ${sortedList.length} remediation action(s) identified`;

  const inventoryRows: Record<string, string>[] = enrichedMaps.map((m) => ({
    "Map ID": m.id,
    "Description": m.description,
    "Enabled": String(m.enabled),
    "Routing": m.routing || "—",
    "IP Count": String(m.ips.length),
    "Zone Count": String(m.zones.length),
    "Membership Count": String(m.memberships.length),
  }));
  const inventoryCsv = formatCSV(
    ["Map ID", "Description", "Enabled", "Routing", "IP Count", "Zone Count", "Membership Count"],
    inventoryRows,
  );

  const orphanRows: Record<string, string>[] = orphanedIPs.map((o) => ({
    "Address Map ID": o.address_map_id,
    "Map Description": o.map_description,
    "Orphaned IP": o.ip,
  }));
  const orphanSection = orphanRows.length > 0
    ? formatCSV(["Address Map ID", "Map Description", "Orphaned IP"], orphanRows)
    : "No orphaned IP allocations identified.";

  const zoneRows: Record<string, string>[] = staleZones.map((z) => ({
    "Address Map ID": z.address_map_id,
    "Map Description": z.map_description,
    "Zone ID": z.zone_id,
    "Zone Name": z.zone_name,
    "Reason": z.reason,
  }));
  const zoneSection = zoneRows.length > 0
    ? formatCSV(["Address Map ID", "Map Description", "Zone ID", "Zone Name", "Reason"], zoneRows)
    : "No stale zone memberships identified.";

  const delegRows: Record<string, string>[] = staleDelegations.map((d) => ({
    "Prefix CIDR": d.prefix_cidr,
    "Delegation CIDR": d.delegation_cidr,
    "Delegated To Account": d.delegated_to_account,
    "Delegation ID": d.delegation_id,
    "Created At": d.created_at,
  }));
  const delegSection = delegRows.length > 0
    ? formatCSV(["Prefix CIDR", "Delegation CIDR", "Delegated To Account", "Delegation ID", "Created At"], delegRows)
    : "No stale prefix delegations identified.";

  const maxRemRows = getMaxResults("concise");
  const shownRem = sortedList.slice(0, maxRemRows);
  const remRows: Record<string, string>[] = shownRem.map((r) => ({
    "Type": r.type,
    "Entity ID": r.entity_id,
    "Detail": r.detail,
    "Context": r.context,
    "Recommendation": r.recommendation,
  }));
  const remSection = remRows.length > 0
    ? formatCSV(["Type", "Entity ID", "Detail", "Context", "Recommendation"], remRows)
    : "No remediation actions required.";

  return [
    contextLine,
    `\n### Address Map Inventory\n${inventoryCsv}`,
    `\n### Orphaned IP Allocations\n${orphanSection}`,
    `\n### Stale Zone Memberships\n${zoneSection}`,
    `\n### Stale Prefix Delegations\n${delegSection}`,
    `\n### Remediation Actions\n${remSection}`,
  ].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const addressMapAuditHandler = async (
  rawParams: AddressMapAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AddressMapAuditParams;

  // Phase 1: CRITICAL baseline — list address maps (c1)
  const c1Response = await fetchAddressMaps(ctx, params.account_id);
  const mapList = c1Response.result ?? [];
  if (mapList.length === 0) throw noDataError("AddressMap", `account ${params.account_id}`);

  // Phase 2: Sequential fan-out — GET_ONE per map (c2, depends on c1)
  const c2Responses = await fetchAllAddressMapDetails(ctx, params.account_id, mapList);

  // Phase 3: Parallel independent calls — leases (c3) and prefixes (c4)
  const [c3Result, c4Result] = await Promise.allSettled([
    fetchLeases(ctx, params.account_id),
    fetchPrefixes(ctx, params.account_id),
  ]);

  const leasesAvailable = c3Result.status === "fulfilled";
  const leases = leasesAvailable ? (c3Result.value.result ?? []) : [];
  const prefixes = c4Result.status === "fulfilled" ? (c4Result.value.result ?? []) : [];

  const degraded: string[] = [];
  if (c3Result.status === "rejected") degraded.push("Leases");
  if (c4Result.status === "rejected") degraded.push("Prefixes");

  // Phase 4: Sequential fan-out — delegations per prefix (c5, depends on c4)
  const c5Responses = await fetchAllPrefixDelegations(ctx, params.account_id, prefixes);

  // t1: Merge map list + detail responses → enrichedMaps
  const enrichedMaps = buildEnrichedMaps(mapList, c2Responses, params.address_map_ids);

  // t2: Merge prefixes + delegation responses → prefixesWithDelegations
  const prefixesWithDelegations = buildPrefixesWithDelegations(prefixes, c5Responses, params.prefix_filter);

  // t3: Identify orphaned IPs (skip if leases unavailable)
  const orphanedIPs = leasesAvailable ? computeOrphanedIPs(enrichedMaps, leases) : [];

  // t4: Identify stale zone memberships
  const staleZones = computeStaleZones(enrichedMaps);

  // t5: Identify stale delegations via CIDR containment
  const staleDelegations = computeStaleDelegations(enrichedMaps, prefixesWithDelegations);

  // t6+t7: Build and sort remediation list
  const remediationList = buildRemediationList(orphanedIPs, staleZones, staleDelegations);
  const sortedRemediationList = sortRemediationList(remediationList);

  // Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const content = buildOutputContent(
    enrichedMaps,
    prefixes.length,
    orphanedIPs,
    staleZones,
    staleDelegations,
    sortedRemediationList,
  );

  const totalItems = sortedRemediationList.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);

  // Hints
  const hints: string[] = [
    "Address map IPs are cross-referenced against active leases; an IP with no lease may still be valid if managed outside the lease system.",
    "Zone memberships on maps with no IP assignments cannot route traffic and should be removed or IPs should be assigned to the map.",
    "Delegated CIDRs with no corresponding address map IP entries may represent freed address space available for reallocation.",
    "c2 (GET_ONE per map) and c5 (delegations per prefix) are fan-out calls; execution is sequential to avoid rate limits.",
  ];
  if (orphanedIPs.length > 0) {
    hints.push(`${orphanedIPs.length} IP(s) assigned to address maps have no active lease — verify if manually managed or remove from the map`);
  }
  if (staleZones.length > 0) {
    hints.push(`${staleZones.length} zone membership(s) found on maps with no IP assignments — routing is non-functional for these zones`);
  }
  if (staleDelegations.length > 0) {
    hints.push(`${staleDelegations.length} delegated CIDR(s) not represented in any address map — may be available for reallocation`);
  }
  if (remediationList.length === 0) {
    hints.push("No stale entries or orphaned allocations detected — address map configuration is clean");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — AddressMapAuditInput is used by the tool registry
void AddressMapAuditInput;
