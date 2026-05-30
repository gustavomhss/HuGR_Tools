// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { NetworkThreatViewInput } from "./schema.js";
import type {
  NetworkThreatViewParams,
  NetworkBan,
  NetworkBanResponse,
  NetworkRestrictionResponse,
  EnrichedBan,
  ThreatSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── CIDR helpers ─────────────────────────────────────────────────

function ipToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => acc * 256 + parseInt(part, 10), 0) >>> 0;
}

function isIpInCidr(ip: string, cidr: string): boolean {
  const slashIdx = cidr.indexOf("/");
  if (slashIdx === -1) return ip === cidr;
  const network = cidr.slice(0, slashIdx);
  const prefix = parseInt(cidr.slice(slashIdx + 1), 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : ((~0 << (32 - prefix)) >>> 0);
  return (ipToInt(network) & mask) === (ipToInt(ip) & mask);
}

function isIpInAnyCidr(ip: string, cidrs: string[]): boolean {
  return cidrs.some((cidr) => isIpInCidr(ip, cidr));
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchNetworkBans(
  ctx: ToolContext<SupabaseProvider>,
  params: NetworkThreatViewParams,
): Promise<NetworkBanResponse> {
  const body: Record<string, unknown> = {};
  if (params.ip_addresses && params.ip_addresses.length > 0) {
    body["ipAddresses"] = params.ip_addresses;
  }
  // Try enriched endpoint first, fall back to standard retrieve
  let raw: Record<string, unknown>;
  try {
    raw = await ctx.provider.supabase.post<Record<string, unknown>>(
      `/v1/projects/${params.project_ref}/network-bans/retrieve/enriched`,
      body,
    );
  } catch {
    raw = await ctx.provider.supabase.post<Record<string, unknown>>(
      `/v1/projects/${params.project_ref}/network-bans/retrieve`,
      body,
    );
  }
  // Supabase API returns {banned_ipv4_addresses: [...]} not {bans: [...]}
  const bans = (raw as { bans?: NetworkBan[] }).bans
    ?? ((raw as { banned_ipv4_addresses?: NetworkBan[] }).banned_ipv4_addresses ?? []);
  return { bans };
}

async function fetchNetworkRestrictions(
  ctx: ToolContext<SupabaseProvider>,
  params: NetworkThreatViewParams,
): Promise<NetworkRestrictionResponse> {
  const raw = await ctx.provider.supabase.get<Record<string, unknown>>(
    `/v1/projects/${params.project_ref}/network-restrictions`,
  );
  // Supabase API returns {config: {dbAllowedCidrs: [...]}, entitlement, status}
  const config = (raw as { config?: { dbAllowedCidrs?: string[] } }).config;
  const cidrs = config?.dbAllowedCidrs ?? (raw as { allowed_cidr_ranges?: string[] }).allowed_cidr_ranges ?? [];
  const status = (raw as { status?: string }).status ?? (raw as { entitlement?: string }).entitlement ?? "unknown";
  return {
    allowed_cidr_ranges: cidrs,
    status,
    applied_at: null,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function buildBansSection(shownBans: EnrichedBan[]): string {
  const headers = ["IP Address", "Reason", "Banned At", "In Allowlist"];
  const rows: Record<string, string>[] = shownBans.map((ban) => ({
    "IP Address": ban.ip_address,
    "Reason": ban.reason,
    "Banned At": ban.created_at,
    "In Allowlist": ban.inAllowlist === null ? "unknown" : String(ban.inAllowlist),
  }));
  return `## Active Network Bans\n${formatCSV(headers, rows)}`;
}

function buildRestrictionSection(
  allowedCidrs: string[],
  restrictionStatus: string,
  restrictionAppliedAt: string,
  c2Degraded: boolean,
): string {
  if (c2Degraded) {
    return "## Network Restriction Allowlist\nNetwork Restriction Allowlist unavailable";
  }
  const headers = ["CIDR Range", "Status", "Applied At"];
  const rows: Record<string, string>[] = allowedCidrs.map((cidr) => ({
    "CIDR Range": cidr,
    "Status": restrictionStatus,
    "Applied At": restrictionAppliedAt,
  }));
  return `## Network Restriction Allowlist\n${formatCSV(headers, rows)}`;
}

function buildSummarySection(summary: ThreatSummary): string {
  return [
    "## Threat Summary",
    `Ban Count: ${summary.banCount}`,
    `CIDR Restrictions: ${summary.cidrCount}`,
    `Overlapping IPs: ${summary.overlapsCount}`,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const networkThreatViewHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as NetworkThreatViewParams;

  // ── Step 1: Fetch data (parallel) ──────────────────────────
  const [r1, r2] = await Promise.allSettled([
    fetchNetworkBans(ctx, params),
    fetchNetworkRestrictions(ctx, params),
  ]);

  // c1 is CRITICAL — rethrow on failure
  if (r1.status === "rejected") {
    throw r1.reason as Error;
  }

  // c2 is ENRICHMENT — degrade gracefully on failure
  const c2Degraded = r2.status === "rejected";
  const restriction = r2.status === "fulfilled" ? r2.value : null;

  // ── Step 2: Transform ───────────────────────────────────────
  // t1: Extract bans
  const bannedIPs = r1.value.bans ?? [];

  // t2: Extract CIDRs
  const allowedCidrs = restriction?.allowed_cidr_ranges ?? [];
  const restrictionStatus = restriction?.status ?? "unknown";
  const restrictionAppliedAt = restriction?.applied_at ?? "—";

  // t3: Enrich with inAllowlist (null when c2 degraded, boolean otherwise)
  const enrichedBans: EnrichedBan[] = bannedIPs.map((ban) => ({
    ...ban,
    inAllowlist: c2Degraded ? null : isIpInAnyCidr(ban.ip_address, allowedCidrs),
  }));

  // t4: Sort by created_at DESC
  const sortedBans = [...enrichedBans].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );

  // t5: Aggregate summary
  const banCount = sortedBans.length;
  const cidrCount = allowedCidrs.length;
  const overlapsCount = sortedBans.filter((b) => b.inAllowlist === true).length;
  const threatSummary: ThreatSummary = { banCount, cidrCount, overlapsCount, c2Degraded };

  // ── Step 3: Format output ───────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedBans.length;
  const shownBans = sortedBans.slice(0, maxResults);

  const contextLine = `Showing ${banCount} active bans and ${cidrCount} CIDR restrictions for project ${params.project_ref}`;

  const content = [
    contextLine,
    buildBansSection(shownBans),
    buildRestrictionSection(
      allowedCidrs,
      restrictionStatus,
      String(restrictionAppliedAt),
      c2Degraded,
    ),
    buildSummarySection(threatSummary),
  ].join("\n\n");

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shownBans.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Network bans block specific IPs from database access; network restrictions define the CIDR allowlist for all inbound connections.",
    "Network bans are retrieved via POST request body — omit ip_addresses parameter to retrieve all active bans for the project.",
    "An IP appearing in both the ban list and the allowlist indicates a potential misconfiguration that warrants review.",
  ];

  if (threatSummary.overlapsCount > 0) {
    hints.push(
      `${threatSummary.overlapsCount} banned IPs overlap with the network restriction allowlist — review allowlist CIDRs for potential misconfiguration.`,
    );
  }
  if (threatSummary.banCount === 0) {
    hints.push("No active network bans found for this project.");
  }
  if (threatSummary.cidrCount === 0 && !threatSummary.c2Degraded) {
    hints.push(
      "No CIDR restrictions configured — all IPs are allowed to connect unless individually banned.",
    );
  }
  if (threatSummary.c2Degraded) {
    hints.push(
      "Network restriction allowlist could not be retrieved — allowlist overlap analysis unavailable. Ban list is complete.",
    );
  }

  return { content: trimmed, hints, pagination };
};

void NetworkThreatViewInput;
