import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ZoneReadinessCheckInput } from "./schema.js";
import type {
  ZoneReadinessCheckParams,
  ZoneApiResult,
  DnsRecordApiResult,
  ZoneInfo,
  ChecklistResult,
  RequiredRecord,
  SatisfiedRecord,
  DnssecInfo,
  SecondaryDnsInfo,
  ReadinessChecks,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  params: ZoneReadinessCheckParams,
): Promise<CloudflareResponse<ZoneApiResult[]>> {
  const queryParams: Record<string, string> = {
    name: params.domain_name,
    per_page: "5",
  };
  if (params.account_id) {
    queryParams["account.id"] = params.account_id;
  }
  return ctx.provider.get<ZoneApiResult[]>("/zones", queryParams);
}

async function fetchDnsRecords(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnsRecordApiResult[]>> {
  return ctx.provider.get<DnsRecordApiResult[]>(`/zones/${zoneId}/dns_records`, { per_page: "1000" });
}

async function fetchDnssec(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<unknown>> {
  return ctx.provider.get<unknown>(`/zones/${zoneId}/dnssec`);
}

async function fetchSecondaryDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<unknown>> {
  return ctx.provider.get<unknown>(`/zones/${zoneId}/secondary_dns/incoming`);
}

// ─── Transform helpers ───────────────────────────────────────────

function extractZoneInfo(zone: ZoneApiResult): ZoneInfo {
  return {
    zone_id: zone.id,
    domain: zone.name,
    status: zone.status,
    paused: zone.paused,
    name_servers: zone.name_servers,
    original_name_servers: zone.original_name_servers,
    account_name: zone.account.name,
    plan_name: zone.plan.name,
    created_on: zone.created_on,
  };
}

function computeChecklist(
  records: DnsRecordApiResult[],
  required: Array<{ type: string; name: string }> | null | undefined,
  domain: string,
): ChecklistResult {
  if (!required || required.length === 0) {
    return { satisfied: [], missing: [] };
  }
  const satisfied: SatisfiedRecord[] = [];
  const missing: RequiredRecord[] = [];
  for (const req of required) {
    const match = records.find(
      (r) =>
        r.type === req.type &&
        (r.name === req.name || r.name === `${req.name}.${domain}`),
    );
    if (match) {
      satisfied.push({ type: match.type, name: match.name, content: match.content, ttl: match.ttl });
    } else {
      missing.push({ type: req.type, name: req.name });
    }
  }
  return { satisfied, missing };
}

function extractDnssecInfo(response: CloudflareResponse<unknown> | null): DnssecInfo {
  const empty: DnssecInfo = { available: false, status: "unavailable", ds: null, algorithm: null, digest_type: null, public_key: null };
  if (!response) return empty;
  const r = response.result as { status: string; ds?: string; algorithm?: string; digest_type?: string; public_key?: string } | null;
  if (!r) return empty;
  return {
    available: true,
    status: r.status,
    ds: r.ds ?? null,
    algorithm: r.algorithm ?? null,
    digest_type: r.digest_type ?? null,
    public_key: r.public_key ?? null,
  };
}

function extractSecondaryDnsInfo(response: CloudflareResponse<unknown> | null): SecondaryDnsInfo {
  const empty: SecondaryDnsInfo = { configured: false, peers: [], auto_refresh_seconds: null, last_transferred_from: null, checked_time: null };
  if (!response) return empty;
  const r = response.result as { peers?: string[]; auto_refresh_seconds?: number; last_transferred_from?: string; checked_time?: string } | null;
  if (!r) return empty;
  return {
    configured: true,
    peers: r.peers ?? [],
    auto_refresh_seconds: r.auto_refresh_seconds ?? null,
    last_transferred_from: r.last_transferred_from ?? null,
    checked_time: r.checked_time ?? null,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatZoneActivationSection(zoneInfo: ZoneInfo, overallStatus: string): string {
  return [
    "## Zone Activation Status",
    `Domain: ${zoneInfo.domain}`,
    `Status: ${zoneInfo.status}`,
    `Paused: ${zoneInfo.paused}`,
    `Plan: ${zoneInfo.plan_name}`,
    `Account: ${zoneInfo.account_name}`,
    `Created: ${zoneInfo.created_on}`,
    `Name Servers: ${zoneInfo.name_servers.join(", ")}`,
    `Overall Status: ${overallStatus}`,
  ].join("\n");
}

function formatDnssecSection(dnssec: DnssecInfo): string {
  if (!dnssec.available) {
    return "## DNSSEC Status\nStatus: unavailable\nDS Record: N/A";
  }
  return [
    "## DNSSEC Status",
    `Status: ${dnssec.status}`,
    `Algorithm: ${dnssec.algorithm ?? "N/A"}`,
    `Digest Type: ${dnssec.digest_type ?? "N/A"}`,
    `DS Record: ${dnssec.ds ?? "not ready"}`,
  ].join("\n");
}

function formatSecondaryDnsSection(secondary: SecondaryDnsInfo): string {
  if (!secondary.configured) {
    return "## Secondary DNS Transfer\nConfigured: false\nPeers: none";
  }
  return [
    "## Secondary DNS Transfer",
    `Configured: true`,
    `Peers: ${secondary.peers.join(", ")}`,
    `Auto Refresh: ${secondary.auto_refresh_seconds}s`,
    `Last Transferred From: ${secondary.last_transferred_from ?? "N/A"}`,
    `Last Checked: ${secondary.checked_time ?? "N/A"}`,
  ].join("\n");
}

function formatReadinessSummarySection(checks: ReadinessChecks, overallStatus: string): string {
  const mark = (v: boolean) => (v ? "PASS" : "FAIL");
  return [
    "## Readiness Summary",
    `Overall: ${overallStatus}`,
    `Zone Active: ${mark(checks.zone_active)}`,
    `Records Complete: ${mark(checks.records_complete)}`,
    `DNSSEC Active: ${mark(checks.dnssec_active)}`,
    `Secondary DNS Configured: ${mark(checks.secondary_dns_configured)}`,
  ].join("\n");
}

function buildContent(
  params: ZoneReadinessCheckParams,
  zoneInfo: ZoneInfo,
  records: DnsRecordApiResult[],
  totalCount: number,
  checklist: ChecklistResult,
  dnssec: DnssecInfo,
  secondary: SecondaryDnsInfo,
  checks: ReadinessChecks,
  overallStatus: string,
): { content: string; total: number; shown: number } {
  const maxRec = getMaxResults("concise");
  const shownRecs = records.slice(0, maxRec);
  const sections: string[] = [];

  sections.push(formatZoneActivationSection(zoneInfo, overallStatus));

  const recRows: Record<string, string>[] = shownRecs.map((r) => ({
    "Type": r.type,
    "Name": r.name,
    "Content": r.content,
    "TTL": String(r.ttl),
    "Proxied": String(r.proxied),
  }));
  const recCsv = formatCSV(["Type", "Name", "Content", "TTL", "Proxied"], recRows);
  sections.push(`## DNS Record Inventory (${totalCount} total)\n${recCsv}`);

  if (params.required_records && params.required_records.length > 0) {
    const clRows: Record<string, string>[] = [
      ...checklist.satisfied.map((r) => ({ "Status": "PRESENT", "Type": r.type, "Name": r.name, "Content": r.content })),
      ...checklist.missing.map((r) => ({ "Status": "MISSING", "Type": r.type, "Name": r.name, "Content": "" })),
    ];
    const clCsv = formatCSV(["Status", "Type", "Name", "Content"], clRows);
    sections.push(`## Record Checklist\n${clCsv}`);
  }

  sections.push(formatDnssecSection(dnssec));
  sections.push(formatSecondaryDnsSection(secondary));
  sections.push(formatReadinessSummarySection(checks, overallStatus));

  const secondaryStatus = secondary.configured ? "configured" : "not configured";
  const ctxLine = `Zone readiness report for ${params.domain_name} — ${overallStatus} (${totalCount} DNS records, DNSSEC: ${dnssec.status}, Secondary DNS: ${secondaryStatus})`;
  const content = `${ctxLine}\n\n${sections.join("\n\n")}`;
  return { content, total: totalCount, shown: shownRecs.length };
}

function buildHints(
  zoneInfo: ZoneInfo,
  checklist: ChecklistResult,
  dnssec: DnssecInfo,
  secondary: SecondaryDnsInfo,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Zone status values: active=operational and serving DNS, pending=awaiting nameserver delegation at registrar, initializing=Cloudflare is setting up the zone, moved=nameservers changed away from Cloudflare",
    "DNSSEC status values: active=DNSSEC enabled and DS record published at registrar, disabled=DNSSEC not enabled, pending=DS record not yet published, error=DNSSEC chain broken",
    "TTL values in DNS records are in seconds. TTL=1 means automatic (Cloudflare-managed TTL). Minimum TTL for proxied records is 1.",
    "Secondary DNS incoming transfer configured means this zone receives updates from a primary DNS provider via AXFR/IXFR. Not required for zones managed directly in Cloudflare.",
  ];
  if (zoneInfo.status !== "active") {
    hints.push(
      `Zone status is ${zoneInfo.status} — nameserver delegation at the registrar may be incomplete. Assign Cloudflare nameservers ${zoneInfo.name_servers.join(", ")} at the registrar and wait for propagation.`,
    );
  }
  if (zoneInfo.paused) {
    hints.push("Zone is paused — Cloudflare is not proxying or serving DNS responses for this zone. Resume the zone to activate full functionality.");
  }
  if (checklist.missing.length > 0) {
    hints.push(
      `${checklist.missing.length} required DNS records are missing: ${checklist.missing.map((r) => `${r.type} ${r.name}`).join(", ")}. Add these records before considering the zone fully ready.`,
    );
  }
  if (dnssec.available && dnssec.status !== "active") {
    hints.push(`DNSSEC status is ${dnssec.status} — publish the DS record at the registrar to complete DNSSEC delegation. DS record value: ${dnssec.ds}`);
  }
  if (!dnssec.available || dnssec.status === "unavailable") {
    hints.push("DNSSEC configuration data is unavailable. Verify DNSSEC settings manually in the Cloudflare dashboard.");
  }
  if (!secondary.configured) {
    hints.push("No incoming secondary DNS zone transfer is configured. If this zone should receive updates from a primary DNS provider, configure secondary DNS incoming transfer with peer IP and TSIG key.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const zoneReadinessCheckHandler = async (
  rawParams: ZoneReadinessCheckParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ZoneReadinessCheckParams;

  // Step 1: Fetch zones (c1 — CRITICAL, sequential)
  const zonesResponse = await fetchZones(ctx, params);
  const zoneMatch = (zonesResponse.result ?? []).filter(
    (z) => z.name.toLowerCase() === params.domain_name.toLowerCase(),
  );
  if (zoneMatch.length === 0) {
    throw noDataError("zone", `domain ${params.domain_name}`);
  }
  const zone = zoneMatch[0]!;

  // Step 2: Fetch c2/c3/c4 in parallel (Promise.allSettled for resilience)
  const [r2, r3, r4] = await Promise.allSettled([
    fetchDnsRecords(ctx, zone.id),
    fetchDnssec(ctx, zone.id),
    fetchSecondaryDns(ctx, zone.id),
  ]);

  const dnsResponse = r2.status === "fulfilled" ? r2.value : null;
  const dnssecResponse = r3.status === "fulfilled" ? r3.value : null;
  const secondaryResponse = r4.status === "fulfilled" ? r4.value : null;
  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("DnsRecord");
  if (r3.status === "rejected") degraded.push("Dnssec");
  if (r4.status === "rejected") degraded.push("SecondaryDns");

  if (!dnsResponse) throw noDataError("DNS records", `zone ${zone.id}`);

  // Step 3: Transform (t2–t7)
  const zoneInfo = extractZoneInfo(zone);
  const dnsRecords = dnsResponse.result ?? [];
  const totalCount = dnsResponse.result_info?.total_count ?? dnsRecords.length;
  const checklist = computeChecklist(dnsRecords, params.required_records as Array<{ type: string; name: string }> | undefined, params.domain_name);
  const dnssecInfo = extractDnssecInfo(dnssecResponse);
  const secondaryDnsInfo = extractSecondaryDnsInfo(secondaryResponse);
  const zoneOk = zoneInfo.status === "active" && !zoneInfo.paused;
  const checks: ReadinessChecks = {
    zone_active: zoneOk,
    records_complete: checklist.missing.length === 0,
    dnssec_active: dnssecInfo.status === "active",
    secondary_dns_configured: secondaryDnsInfo.configured,
  };
  const overallStatus = zoneOk && checks.records_complete ? "READY" : "NOT_READY";

  // Step 4: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const { content, total, shown } = buildContent(
    params, zoneInfo, dnsRecords, totalCount, checklist,
    dnssecInfo, secondaryDnsInfo, checks, overallStatus,
  );
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // Step 5: Hints
  const hints = buildHints(zoneInfo, checklist, dnssecInfo, secondaryDnsInfo, degraded);

  return { content: trimmed, hints, pagination };
};

void ZoneReadinessCheckInput;
