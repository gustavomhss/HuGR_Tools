import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { PrefixOnboardingReadinessInput } from "./schema.js";
import type {
  PrefixOnboardingReadinessParams,
  ExistingPrefix,
  ServiceItem,
  BgpPrefix,
  AccountResult,
  ConflictResult,
  ReadinessSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void PrefixOnboardingReadinessInput; // imported for schema registration

// ─── CIDR helpers ────────────────────────────────────────────────

function ipv4ToUint32(ip: string): number {
  const p = ip.split(".").map(Number);
  return (((p[0]! << 24) | (p[1]! << 16) | (p[2]! << 8) | p[3]!) >>> 0);
}

function expandIPv6(ip: string): string {
  if (!ip.includes("::")) return ip;
  const sides = ip.split("::");
  const left = sides[0] ? sides[0].split(":") : [];
  const right = sides[1] ? sides[1].split(":") : [];
  const fill = Array(8 - left.length - right.length).fill("0") as string[];
  return [...left, ...fill, ...right].join(":");
}

function ipv6ToBigInt(ip: string): bigint {
  return expandIPv6(ip)
    .split(":")
    .reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g || "0", 16)), 0n);
}

function detectIPv4Overlap(existing: string, newCidr: string): string | null {
  const [existIp, existLenStr] = existing.split("/") as [string, string];
  const [newIp, newLenStr] = newCidr.split("/") as [string, string];
  const existLen = parseInt(existLenStr);
  const newLen = parseInt(newLenStr);
  const maskFn = (n: number) => n === 0 ? 0 : ((0xFFFFFFFF << (32 - n)) >>> 0);
  const existMask = maskFn(existLen);
  const newMask = maskFn(newLen);
  const existStart = (ipv4ToUint32(existIp) & existMask) >>> 0;
  const existEnd = (existStart | (~existMask >>> 0)) >>> 0;
  const newStart = (ipv4ToUint32(newIp) & newMask) >>> 0;
  const newEnd = (newStart | (~newMask >>> 0)) >>> 0;
  if (existEnd < newStart || newEnd < existStart) return null;
  if (existLen < newLen && newStart >= existStart && newEnd <= existEnd) return "CONTAINS";
  if (newLen < existLen && existStart >= newStart && existEnd <= newEnd) return "CONTAINED_BY";
  return "OVERLAPS";
}

function detectIPv6Overlap(existing: string, newCidr: string): string | null {
  const [existIp, existLenStr] = existing.split("/") as [string, string];
  const [newIp, newLenStr] = newCidr.split("/") as [string, string];
  const existLen = parseInt(existLenStr);
  const newLen = parseInt(newLenStr);
  const MAX = (1n << 128n) - 1n;
  const maskFn = (n: number) => n === 0 ? 0n : ((MAX << BigInt(128 - n)) & MAX);
  const existMask = maskFn(existLen);
  const newMask = maskFn(newLen);
  const existStart = ipv6ToBigInt(existIp) & existMask;
  const existEnd = existStart | (MAX & ~existMask);
  const newStart = ipv6ToBigInt(newIp) & newMask;
  const newEnd = newStart | (MAX & ~newMask);
  if (existEnd < newStart || newEnd < existStart) return null;
  if (existLen < newLen && newStart >= existStart && newEnd <= existEnd) return "CONTAINS";
  if (newLen < existLen && existStart >= newStart && existEnd <= newEnd) return "CONTAINED_BY";
  return "OVERLAPS";
}

function detectCidrOverlap(existing: string, newCidr: string): string | null {
  if (existing === newCidr) return "EQUAL";
  return newCidr.includes(".") ? detectIPv4Overlap(existing, newCidr) : detectIPv6Overlap(existing, newCidr);
}

// ─── Transform helpers ───────────────────────────────────────────

function computeConflicts(existing: ExistingPrefix[], newCidr: string): ConflictResult[] {
  const results: ConflictResult[] = [];
  for (const prefix of existing) {
    const overlapType = detectCidrOverlap(prefix.cidr, newCidr);
    if (overlapType !== null) {
      results.push({ id: prefix.id, cidr: prefix.cidr, description: prefix.description, approved: prefix.approved, overlap_type: overlapType });
    }
  }
  return results;
}

function computeReferencePrefixId(existing: ExistingPrefix[], newCidr: string): string | null {
  const isIPv4 = newCidr.includes(".");
  const newLen = parseInt(newCidr.split("/")[1]!);
  const sameFamily = existing.filter((p) => isIPv4 ? p.cidr.includes(".") : p.cidr.includes(":"));
  if (sameFamily.length === 0) return null;
  let best = sameFamily[0]!;
  let bestDiff = Math.abs(parseInt(best.cidr.split("/")[1]!) - newLen);
  for (const p of sameFamily.slice(1)) {
    const diff = Math.abs(parseInt(p.cidr.split("/")[1]!) - newLen);
    if (diff < bestDiff) { best = p; bestDiff = diff; }
  }
  return best.id;
}

function enrichServices(
  rawServices: Array<{ id: string; name: string; type: string }>,
  targetService: string | null,
): ServiceItem[] {
  const items: ServiceItem[] = rawServices.map((s) => ({
    id: s.id,
    name: s.name,
    type: s.type,
    is_target: targetService != null && s.name.toLowerCase() === targetService.toLowerCase(),
  }));
  items.sort((a, b) => {
    if (a.is_target && !b.is_target) return -1;
    if (!a.is_target && b.is_target) return 1;
    return a.name.localeCompare(b.name);
  });
  return items;
}

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchPrefixes(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ExistingPrefix[]>> {
  return ctx.provider.get<ExistingPrefix[]>(
    `/accounts/${accountId}/addressing/prefixes`,
  );
}

async function fetchServices(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<Array<{ id: string; name: string; type: string }>>> {
  return ctx.provider.get<Array<{ id: string; name: string; type: string }>>(
    `/accounts/${accountId}/addressing/services`,
  );
}

async function fetchBgpPrefixes(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  prefixId: string,
): Promise<CloudflareResponse<BgpPrefix[]>> {
  return ctx.provider.get<BgpPrefix[]>(
    `/accounts/${accountId}/addressing/prefixes/${prefixId}/bgp/prefixes`,
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<AccountResult>> {
  return ctx.provider.get<AccountResult>(
    `/accounts/${accountId}`,
  );
}

// ─── Handler ─────────────────────────────────────────────────────

export const prefixOnboardingReadinessHandler = async (
  rawParams: PrefixOnboardingReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PrefixOnboardingReadinessParams;
  const targetService: string | null = params.target_service ?? null;

  // ── Step 1: Fetch c1, c2, c4 in parallel ───────────────────
  const [r1, r2, r4] = await Promise.allSettled([
    fetchPrefixes(ctx, params.account_id),
    fetchServices(ctx, params.account_id),
    fetchAccount(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw noDataError("IpAddressManagement", "fetching existing prefixes");
  const existingPrefixes: ExistingPrefix[] = r1.value.result ?? [];

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("Services");
  if (r4.status === "rejected") degraded.push("Account");

  const rawServices = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  const accountResult: AccountResult | null = r4.status === "fulfilled" ? (r4.value.result ?? null) : null;

  // ── c3: Conditional fetch (depends on c1 / t3) ─────────────
  const referencePrefixId = computeReferencePrefixId(existingPrefixes, params.new_prefix_cidr);
  let bgpPatterns: BgpPrefix[] = [];
  if (referencePrefixId !== null) {
    try {
      const bgpResponse = await fetchBgpPrefixes(ctx, params.account_id, referencePrefixId);
      bgpPatterns = (bgpResponse.result ?? []).slice().sort((a, b) => a.cidr.localeCompare(b.cidr));
    } catch (_e) {
      degraded.push("BgpPrefixes");
    }
  }

  // ── Step 2: Transform ───────────────────────────────────────
  const conflicts = computeConflicts(existingPrefixes, params.new_prefix_cidr);
  const availableServices = enrichServices(rawServices, targetService);
  const conflictStatus = conflicts.length === 0 ? "CLEAR" : "CONFLICT_DETECTED";
  const summary: ReadinessSummary = {
    conflict_status: conflictStatus,
    conflict_count: conflicts.length,
    bgp_pattern_count: bgpPatterns.length,
    services_available_count: availableServices.length,
    target_service_available: availableServices.some((s) => s.is_target),
    ready_to_onboard: conflictStatus === "CLEAR",
    account_name: accountResult?.name ?? null,
  };

  // ── Step 3: Format output ───────────────────────────────────
  const maxRows = getMaxResults("concise");

  const summarySection = buildKvSection("Readiness Summary", {
    "New Prefix CIDR": params.new_prefix_cidr,
    "Conflict Status": summary.conflict_status,
    "Conflict Count": String(summary.conflict_count),
    "Ready to Onboard": String(summary.ready_to_onboard),
    "BGP Pattern Count": String(summary.bgp_pattern_count),
    "Services Available Count": String(summary.services_available_count),
    "Target Service Available": String(summary.target_service_available),
    "Account Name": summary.account_name ?? "N/A",
  });

  const conflictRows: Record<string, string>[] = conflicts.slice(0, maxRows).map((c) => ({
    "Existing CIDR": c.cidr,
    "Description": c.description,
    "Overlap Type": c.overlap_type,
    "Approved": c.approved,
  }));
  const conflictSection = `### CIDR Conflict Check\n${formatCSV(
    ["Existing CIDR", "Description", "Overlap Type", "Approved"],
    conflictRows,
  )}`;

  const serviceRows: Record<string, string>[] = availableServices.slice(0, maxRows).map((s) => ({
    "Service ID": s.id,
    "Name": s.name,
    "Type": s.type,
    "Target": String(s.is_target),
  }));
  const serviceSection = `### Available Services for Binding\n${formatCSV(
    ["Service ID", "Name", "Type", "Target"],
    serviceRows,
  )}`;

  const bgpRows: Record<string, string>[] = bgpPatterns.slice(0, maxRows).map((b) => ({
    "Sub-Prefix CIDR": b.cidr,
    "Advertised": String(b.advertised),
    "On-Demand Enabled": String(b.on_demand_enabled),
    "Service Bindings Count": String(b.service_binding_count),
  }));
  const bgpSection = `### BGP Sub-Prefix Patterns (Reference Prefix)\n${formatCSV(
    ["Sub-Prefix CIDR", "Advertised", "On-Demand Enabled", "Service Bindings Count"],
    bgpRows,
  )}`;

  const accountSection = accountResult
    ? buildKvSection("Account Info", {
        "Account ID": accountResult.id,
        "Account Name": accountResult.name,
        "Account Type": accountResult.type,
        "Created On": accountResult.created_on,
      })
    : "### Account Info\nN/A";

  const contextLine = `Onboarding readiness check for ${params.new_prefix_cidr} on account ${params.account_id} — ${summary.conflict_count} conflict(s) detected, ready_to_onboard: ${String(summary.ready_to_onboard)}`;
  const content = `${contextLine}\n\n${[summarySection, conflictSection, serviceSection, bgpSection, accountSection].join("\n\n")}`;

  const total = conflicts.length + availableServices.length + bgpPatterns.length;
  const shown = Math.min(conflicts.length, maxRows) + Math.min(availableServices.length, maxRows) + Math.min(bgpPatterns.length, maxRows);
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "CIDR conflict detection compares the new prefix against all existing prefixes in the account using IP range overlap logic (EQUAL, CONTAINS, CONTAINED_BY, OVERLAPS) — computed client-side, not via a dedicated API endpoint.",
    "BGP sub-prefix patterns are sampled from the most similar existing prefix by IP family and prefix length — this is a heuristic reference, not from the new prefix itself.",
    "Service availability is account-scoped — not all accounts have access to all services (e.g., Magic Transit requires prior provisioning by Cloudflare).",
    "Account capacity details from GET /accounts/{account_id} vary by account type — the settings field may not contain explicit prefix count limits.",
  ];

  if (summary.conflict_count > 0) {
    hints.push(`${summary.conflict_count} CIDR conflict(s) detected against existing inventory — resolve all conflicts before proceeding with onboarding.`);
  }
  if (summary.conflict_count === 0) {
    hints.push("No CIDR conflicts detected — the new prefix CIDR is clear in the existing account inventory.");
  }
  if (summary.bgp_pattern_count === 0) {
    hints.push("No BGP sub-prefix patterns found for the reference prefix — this may be the first BYOIP prefix of this IP family in the account, or the reference prefix has no sub-prefixes configured.");
  }
  if (targetService != null && !summary.target_service_available) {
    hints.push(`Target service '${targetService}' was not found in the account's available services — verify the service name or confirm it has been provisioned for this account.`);
  }
  if (summary.services_available_count === 0) {
    hints.push("No services are available for binding in this account — the account may not have any BYOIP-compatible services provisioned.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
