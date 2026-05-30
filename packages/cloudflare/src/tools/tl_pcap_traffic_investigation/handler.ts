import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PcapTrafficInvestigationParams,
  GRETunnel,
  Site,
  ACL,
  PcapEntry,
  PcapDetail,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchGRETunnels(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<{ gre_tunnels: GRETunnel[] }> {
  return (await ctx.provider.get<{ gre_tunnels: GRETunnel[] }>(`/accounts/${accountId}/magic/gre_tunnels`)).result;
}

async function fetchSites(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<{ sites: Site[] }> {
  return (await ctx.provider.get<{ sites: Site[] }>(`/accounts/${accountId}/magic/sites`)).result;
}

async function fetchACLs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  siteId: string,
): Promise<{ acls: ACL[] }> {
  return (await ctx.provider.get<{ acls: ACL[] }>(`/accounts/${accountId}/magic/sites/${siteId}/acls`)).result;
}

async function fetchPCAPs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<PcapEntry[]> {
  return (await ctx.provider.get<PcapEntry[]>(`/accounts/${accountId}/pcaps`)).result;
}

async function fetchPCAPDetailSafe(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  pcapId: string | undefined | null,
): Promise<PcapDetail | null> {
  if (!pcapId) return null;
  try {
    const resp = await ctx.provider.get<PcapDetail>(`/accounts/${accountId}/pcaps/${pcapId}`);
    return resp.result ?? null;
  } catch {
    return null;
  }
}

// ─── Transform helpers ───────────────────────────────────────────

function filterTunnels(
  tunnels: GRETunnel[],
  filter: string | null,
): { filtered: GRETunnel[]; filterMissed: boolean } {
  if (!filter) return { filtered: tunnels, filterMissed: false };
  const filtered = tunnels.filter(t =>
    t.name.toLowerCase().includes(filter.toLowerCase()),
  );
  return { filtered, filterMissed: filtered.length === 0 };
}

function resolveMatchedSite(
  sites: Site[],
  filteredTunnels: GRETunnel[],
  siteId: string | null,
): Site | null {
  if (siteId) return sites.find(s => s.id === siteId) ?? null;
  for (const tunnel of filteredTunnels) {
    const prefix = (tunnel.name.split("-")[0] ?? "").toLowerCase();
    const match = sites.find(
      s => s.connector?.id === tunnel.id || s.name.toLowerCase().includes(prefix),
    );
    if (match) return match;
  }
  return sites[0] ?? null;
}

function sortPcaps(pcaps: PcapEntry[]): PcapEntry[] {
  return [...pcaps]
    .sort((a, b) => b.submitted.localeCompare(a.submitted))
    .slice(0, 10);
}

function enrichPcaps(pcaps: PcapEntry[], detail: PcapDetail | null): PcapEntry[] {
  if (!detail) return pcaps;
  return pcaps.map(p => (p.id === detail.id ? { ...p, ...detail } : p));
}

function derivePcapStatus(detail: PcapDetail | null, recentPcaps: PcapEntry[]): string {
  if (detail?.status) return detail.status;
  if (recentPcaps.length > 0 && recentPcaps[0]) return recentPcaps[0].status;
  return "none";
}

function computeHypothesis(
  filteredTunnels: GRETunnel[],
  tunnelIssue: boolean,
  aclCandidate: boolean,
  pcapStatus: string,
  restrictiveCount: number,
): string[] {
  const findings: string[] = [];
  if (tunnelIssue) {
    findings.push(
      "TUNNEL_HEALTH: One or more tunnels show degraded health check rate — likely encapsulation or path issue",
    );
  }
  if (aclCandidate) {
    findings.push(
      `ACL_FILTERING: ${restrictiveCount} restrictive ACL rules found — may be blocking legitimate traffic`,
    );
  }
  if (pcapStatus === "complete") {
    findings.push("PCAP_READY: Capture data available for traffic-level analysis");
  }
  if (pcapStatus === "pending") {
    findings.push("PCAP_PENDING: Capture in progress — check back for completed data");
  }
  if (pcapStatus === "none") {
    findings.push(
      "NO_CAPTURES: No existing packet captures found — initiate via Cloudflare dashboard",
    );
  }
  if (filteredTunnels.length === 0) {
    findings.push(
      "NO_TUNNELS_MATCHED: Tunnel filter returned no results — broaden search criteria",
    );
  }
  return findings;
}

// ─── Format helpers ──────────────────────────────────────────────

function buildSiteKV(site: Site | null): string {
  if (!site) return "  No site resolved";
  return [
    `  Site ID:   ${site.id}`,
    `  Name:      ${site.name}`,
    `  HA Mode:   ${site.ha_mode}`,
    `  Connector: ${site.connector?.name ?? "N/A"} (${site.connector?.id ?? "N/A"})`,
    `  Location:  lat=${site.location?.lat ?? "N/A"}, lon=${site.location?.lon ?? "N/A"}`,
  ].join("\n");
}

function buildContent(
  accountId: string,
  filteredTunnels: GRETunnel[],
  matchedSite: Site | null,
  acls: ACL[],
  pcaps: PcapEntry[],
  hypothesis: string[],
  aclCount: number,
): string {
  const contextLine = `Investigating traffic anomaly for account ${accountId} — ${filteredTunnels.length} tunnels, ${aclCount} ACL rules, ${pcaps.length} captures found`;

  const tunnelHeaders = ["Name", "Customer Endpoint", "Cloudflare Endpoint", "Health Check Rate", "Health Enabled", "MTU"];
  const tunnelRows: Record<string, string>[] = filteredTunnels.map(t => ({
    "Name": t.name,
    "Customer Endpoint": t.customer_gre_endpoint,
    "Cloudflare Endpoint": t.cloudflare_gre_endpoint,
    "Health Check Rate": t.health_check.rate,
    "Health Enabled": String(t.health_check.enabled),
    "MTU": String(t.mtu),
  }));
  const tunnelSection = tunnelRows.length > 0
    ? formatCSV(tunnelHeaders, tunnelRows)
    : "  No tunnels matched";

  const aclHeaders = ["Name", "Forward Locally", "Protocols", "LAN 1", "LAN 2", "Description"];
  const aclRows: Record<string, string>[] = acls.map(a => ({
    "Name": a.name,
    "Forward Locally": String(a.forward_locally),
    "Protocols": a.protocols.join(", "),
    "LAN 1": `${a.lan_1?.lan_id ?? ""} [${(a.lan_1?.port_ranges ?? []).join(",")}]`,
    "LAN 2": `${a.lan_2?.lan_id ?? ""} [${(a.lan_2?.port_ranges ?? []).join(",")}]`,
    "Description": a.description,
  }));
  const aclSection = aclRows.length > 0
    ? formatCSV(aclHeaders, aclRows)
    : "  No ACL rules configured";

  const pcapHeaders = ["ID", "Status", "Type", "System", "Submitted", "Byte Limit"];
  const pcapRows: Record<string, string>[] = pcaps.map(p => ({
    "ID": p.id,
    "Status": p.status,
    "Type": p.type,
    "System": p.system,
    "Submitted": p.submitted,
    "Byte Limit": String(p.byte_limit),
  }));
  const pcapSection = pcapRows.length > 0
    ? formatCSV(pcapHeaders, pcapRows)
    : "  No packet captures found";

  const hypothesisLines = hypothesis.length > 0
    ? hypothesis.map(h => `  - ${h}`).join("\n")
    : "  - No anomalies detected";

  return [
    contextLine,
    "",
    "## Tunnel Health Status",
    tunnelSection,
    "",
    "## Site Topology",
    buildSiteKV(matchedSite),
    "",
    "## ACL Rules",
    aclSection,
    "",
    "## Recent Packet Captures",
    pcapSection,
    "",
    "## Root Cause Hypothesis",
    hypothesisLines,
  ].join("\n");
}

function buildHints(
  filterMissed: boolean,
  tunnelNameFilter: string | null | undefined,
  pcapAvailable: boolean,
  pcapStatus: string,
  pcapId: string | undefined,
  aclCount: number,
  tunnelIssue: boolean,
): string[] {
  const hints: string[] = [
    "Tunnel health check rate represents the percentage of health probes that succeeded — 100% is healthy, any lower value indicates packet loss on that tunnel path",
    "ACL rules with forward_locally=false and non-empty protocols may be blocking or rerouting traffic on the site's LAN segments",
    "PCAP statuses: pending = capture in progress, complete = data ready, error = capture failed — only complete captures can be analyzed",
    "This tool can only review existing packet captures — initiating new captures requires the Cloudflare dashboard or a POST to /accounts/{account_id}/pcaps (not available in read-only mode)",
    "GRE tunnel encapsulation overhead reduces effective MTU — standard is 1476 bytes for GRE over IP; mismatched MTU causes fragmentation and intermittent drops",
  ];
  if (filterMissed && tunnelNameFilter) {
    hints.push(`No tunnels matched filter '${tunnelNameFilter}' — try a shorter keyword or remove the filter to see all tunnels`);
  }
  if (!pcapAvailable) {
    hints.push("No existing packet captures found for this account — captures must be initiated via the Cloudflare dashboard before PCAP analysis is possible");
  }
  if (pcapStatus === "pending") {
    hints.push("PCAP capture is still in progress — check back shortly for completed capture data");
  }
  if (pcapStatus === "complete" && pcapId) {
    hints.push(`PCAP capture ${pcapId} is complete — download the pcap file via the Cloudflare dashboard for full packet-level traffic analysis`);
  }
  if (aclCount > 0) {
    hints.push(`${aclCount} ACL rules are configured on this site — verify none are filtering traffic matching the anomalous source/destination pattern`);
  }
  if (tunnelIssue) {
    hints.push("One or more tunnels show degraded health — correlate health check timestamps with the anomaly start time to confirm causation");
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const pcapTrafficInvestigationHandler = async (
  rawParams: PcapTrafficInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PcapTrafficInvestigationParams;

  // Step 1: Parallel fetch c1 (GRE tunnels) + c2 (sites)
  const [r1, r2] = await Promise.allSettled([
    fetchGRETunnels(ctx, params.account_id),
    fetchSites(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw noDataError("GRE tunnels", params.account_id);
  if (r2.status === "rejected") throw noDataError("Sites", params.account_id);

  const greTunnels = r1.value?.gre_tunnels ?? [];
  const sites = r2.value?.sites ?? [];

  if (greTunnels.length === 0) throw noDataError("GRE tunnels", params.account_id);

  // t1: Filter tunnels
  const { filtered: filteredTunnels, filterMissed } = filterTunnels(
    greTunnels,
    params.tunnel_name_filter ?? null,
  );

  // t2: Resolve matched site
  const matchedSite = resolveMatchedSite(sites, filteredTunnels, params.site_id ?? null);
  const siteId = params.site_id ?? matchedSite?.id ?? sites[0]?.id ?? "";

  // c3: Fetch ACLs (sequential, needs site_id)
  const aclsResult = await fetchACLs(ctx, params.account_id, siteId);
  const acls = aclsResult?.acls ?? [];

  // t3: Enrich with ACL analysis
  const restrictiveAcls = acls.filter(a => !a.forward_locally && a.protocols.length > 0);
  const aclCount = acls.length;

  // c4: Fetch PCap list (sequential)
  const rawPcaps = await fetchPCAPs(ctx, params.account_id);
  const pcapArray = Array.isArray(rawPcaps) ? rawPcaps : [];

  // t4: Sort and slice
  const recentPcaps = sortPcaps(pcapArray);
  const pcapAvailable = recentPcaps.length > 0;

  // c5: Fetch PCap detail (ENRICHMENT — degrade gracefully)
  const targetPcapId = params.pcap_id ?? recentPcaps[0]?.id;
  const pcapDetail = await fetchPCAPDetailSafe(ctx, params.account_id, targetPcapId);

  // t5: Enrich PCaps with detail
  const pcapsEnriched = enrichPcaps(recentPcaps, pcapDetail);

  // t6: Compute root cause hypothesis
  const pcapStatus = derivePcapStatus(pcapDetail, recentPcaps);
  const tunnelIssue =
    filteredTunnels.length > 0 &&
    filteredTunnels.some(t => t.health_check.rate !== "100%" || !t.health_check.enabled);
  const aclCandidate = restrictiveAcls.length > 0;
  const hypothesis = computeHypothesis(
    filteredTunnels,
    tunnelIssue,
    aclCandidate,
    pcapStatus,
    restrictiveAcls.length,
  );

  // Step 3: Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxPcaps = getMaxResults("concise");
  const shownPcaps = pcapsEnriched.slice(0, maxPcaps);

  const content = buildContent(
    params.account_id,
    filteredTunnels,
    matchedSite,
    acls,
    shownPcaps,
    hypothesis,
    aclCount,
  );

  const totalItems = filteredTunnels.length + aclCount + pcapsEnriched.length;
  const shownItems = filteredTunnels.length + aclCount + shownPcaps.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, shownItems, 0,
  );

  // Step 4: Hints
  const hints = buildHints(
    filterMissed,
    params.tunnel_name_filter,
    pcapAvailable,
    pcapStatus,
    pcapDetail?.id ?? targetPcapId,
    aclCount,
    tunnelIssue,
  );

  return { content: trimmed, hints, pagination };
};
