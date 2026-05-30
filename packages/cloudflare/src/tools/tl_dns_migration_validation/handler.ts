import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { DnsMigrationValidationInput } from "./schema.js";
import type { DnsMigrationValidationParams, DnsRecord, MigrationEntry } from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal types ──────────────────────────────────────────────

interface MatchedZone {
  id: string | null;
  name: string;
  status: string;
  name_servers: string[];
  original_name_servers: string[];
}

interface ZoneDetailResult {
  id: string;
  name: string;
  status: string;
  name_servers: string[];
  original_name_servers: string[];
  activated_on: string | null;
}

interface ZoneListItem {
  id: string;
  name: string;
  status: string;
  name_servers: string[];
  original_name_servers: string[];
}

interface MigrationSummary {
  total_domains: number;
  active_count: number;
  not_active_count: number;
  go_count: number;
  no_go_count: number;
  total_records: number;
  domain_count: number;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZoneByName(ctx: ToolContext<CloudflareClient>, domain: string): Promise<CloudflareResponse<ZoneListItem[]>> {
  return ctx.provider.get<ZoneListItem[]>("/zones", { name: domain, per_page: "50" });
}

async function fetchZoneDetail(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<ZoneDetailResult>> {
  return ctx.provider.get<ZoneDetailResult>(`/zones/${zoneId}`);
}

async function fetchZoneDnsRecords(ctx: ToolContext<CloudflareClient>, zoneId: string, perPage: number): Promise<CloudflareResponse<DnsRecord[]>> {
  return ctx.provider.get<DnsRecord[]>(`/zones/${zoneId}/dns_records`, { per_page: String(perPage) });
}

async function fetchZoneDnsExport(ctx: ToolContext<CloudflareClient>, zoneId: string): Promise<CloudflareResponse<string | null>> {
  return ctx.provider.get<string | null>(`/zones/${zoneId}/dns_records/export`);
}

// ─── Transform helpers ───────────────────────────────────────────

function buildMatchedZones(
  domains: string[],
  c1Results: PromiseSettledResult<CloudflareResponse<ZoneListItem[]>>[],
): MatchedZone[] {
  return domains.map((domain, i) => {
    const r = c1Results[i];
    if (r !== undefined && r.status === "fulfilled" && r.value.result && r.value.result.length > 0) {
      const zone = r.value.result[0]!;
      return { id: zone.id, name: zone.name, status: zone.status, name_servers: zone.name_servers ?? [], original_name_servers: zone.original_name_servers ?? [] };
    }
    return { id: null, name: domain, status: "zone_not_found", name_servers: [], original_name_servers: [] };
  });
}

function computeRecordTypeBreakdown(records: DnsRecord[]): Record<string, number> {
  const breakdown: Record<string, number> = {};
  for (const record of records) {
    breakdown[record.type] = (breakdown[record.type] ?? 0) + 1;
  }
  return breakdown;
}

function computeMigrationReport(
  allZones: MatchedZone[],
  zonesWithId: Array<MatchedZone & { id: string }>,
  c2Results: PromiseSettledResult<CloudflareResponse<ZoneDetailResult>>[],
  c3Results: PromiseSettledResult<CloudflareResponse<DnsRecord[]>>[],
  c4Results: PromiseSettledResult<CloudflareResponse<string | null>>[],
): MigrationEntry[] {
  const detailMap = new Map<string, ZoneDetailResult>();
  const recordsMap = new Map<string, DnsRecord[]>();
  const exportMap = new Map<string, string | null>();

  zonesWithId.forEach((z, i) => {
    const c2r = c2Results[i];
    if (c2r?.status === "fulfilled" && c2r.value.result) detailMap.set(z.id, c2r.value.result);
    const c3r = c3Results[i];
    recordsMap.set(z.id, c3r?.status === "fulfilled" ? (c3r.value.result ?? []) : []);
    const c4r = c4Results[i];
    exportMap.set(z.id, c4r?.status === "fulfilled" ? (c4r.value.result ?? null) : null);
  });

  return allZones.map(zone => {
    if (zone.id === null) {
      return { domain: zone.name, zone_id: null, status: "zone_not_found", is_active: false, nameservers_display: "", record_count: 0, record_type_breakdown: {}, go_no_go: "NO-GO", bind_export: null, records: [] };
    }
    const detail = detailMap.get(zone.id);
    const status = detail?.status ?? zone.status;
    const nameServers = detail?.name_servers ?? zone.name_servers;
    const records = recordsMap.get(zone.id) ?? [];
    const is_active = status === "active";
    const record_count = records.length;
    return { domain: zone.name, zone_id: zone.id, status, is_active, nameservers_display: nameServers.join(", "), record_count, record_type_breakdown: computeRecordTypeBreakdown(records), go_no_go: is_active && record_count > 0 ? "GO" : "NO-GO", bind_export: exportMap.get(zone.id) ?? null, records };
  });
}

function computeSummary(report: MigrationEntry[]): MigrationSummary {
  const total_domains = report.length;
  const active_count = report.filter(z => z.is_active).length;
  const go_count = report.filter(z => z.go_no_go === "GO").length;
  return { total_domains, active_count, not_active_count: total_domains - active_count, go_count, no_go_count: total_domains - go_count, total_records: report.reduce((sum, z) => sum + z.record_count, 0), domain_count: total_domains };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatBindSection(report: MigrationEntry[]): string {
  const parts: string[] = [];
  for (const e of report) {
    if (e.bind_export) parts.push(`### ${e.domain}\n\`\`\`\n${e.bind_export}\n\`\`\``);
  }
  return parts.join("\n\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const dnsMigrationValidationHandler = async (
  params: DnsMigrationValidationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // ── Step 1: Fetch zones for each domain (c1) ────────────────
  const c1Settled = await Promise.allSettled(
    params.domain_names.map(domain => fetchZoneByName(ctx, domain))
  );

  // ── t1: Build matched zones ─────────────────────────────────
  const matchedZones = buildMatchedZones(params.domain_names, c1Settled);
  const zonesWithId = matchedZones.filter((z): z is MatchedZone & { id: string } => z.id !== null);
  if (zonesWithId.length === 0) throw noDataError("Zone", "no matching zones found");

  // ── Step 2: Fetch zone details, records, exports (c2, c3, c4)
  const c2Results = await Promise.allSettled(zonesWithId.map(z => fetchZoneDetail(ctx, z.id)));
  const c3Results = await Promise.allSettled(zonesWithId.map(z => fetchZoneDnsRecords(ctx, z.id, params.per_page ?? 100)));
  const c4Results = await Promise.allSettled(zonesWithId.map(z => fetchZoneDnsExport(ctx, z.id)));

  // ── Steps t2-t5: Build migration report ────────────────────
  const migrationReport = computeMigrationReport(matchedZones, zonesWithId, c2Results, c3Results, c4Results);

  // ── Step t6: Aggregate summary ──────────────────────────────
  const summary = computeSummary(migrationReport);

  // ── Step 3: Format output ───────────────────────────────────
  const maxResults = getMaxResults("concise");

  const validationRows: Record<string, string>[] = migrationReport.map(e => ({
    "Domain": e.domain,
    "Zone Status": e.status,
    "Nameservers": e.nameservers_display,
    "Record Count": String(e.record_count),
    "Go/No-Go": e.go_no_go,
  }));

  const recordRows: Record<string, string>[] = [];
  for (const entry of migrationReport) {
    for (const r of entry.records) {
      recordRows.push({ "Zone": entry.domain, "Type": r.type, "Name": r.name, "Content": r.content, "TTL": String(r.ttl), "Proxied": r.proxied ? "yes" : "no" });
    }
  }

  const standard = ["A", "AAAA", "CNAME", "MX", "TXT", "NS"];
  const breakdownRows: Record<string, string>[] = migrationReport.map(e => {
    const b = e.record_type_breakdown;
    const other = Object.entries(b).filter(([t]) => !standard.includes(t)).reduce((s, [, c]) => s + c, 0);
    return { "Zone": e.domain, "A": String(b["A"] ?? 0), "AAAA": String(b["AAAA"] ?? 0), "CNAME": String(b["CNAME"] ?? 0), "MX": String(b["MX"] ?? 0), "TXT": String(b["TXT"] ?? 0), "NS": String(b["NS"] ?? 0), "Other": String(other) };
  });

  const bindSection = formatBindSection(migrationReport);

  const contextLine = `Validating ${summary.domain_count} domain(s) for DNS migration cutover: ${summary.go_count} GO, ${summary.no_go_count} NO-GO`;
  const summaryTable = formatCSV(["Domain", "Zone Status", "Nameservers", "Record Count", "Go/No-Go"], validationRows.slice(0, maxResults));
  const inventoryTable = formatCSV(["Zone", "Type", "Name", "Content", "TTL", "Proxied"], recordRows.slice(0, maxResults));
  const breakdownTable = formatCSV(["Zone", "A", "AAAA", "CNAME", "MX", "TXT", "NS", "Other"], breakdownRows);

  const sections: string[] = [
    `## Migration Validation Summary\n${contextLine}\n\n${summaryTable}`,
    `## DNS Record Inventory\n\n${inventoryTable}`,
    `## Record Type Breakdown\n\n${breakdownTable}`,
  ];
  if (bindSection) sections.push(`## BIND Zone Export (for diff comparison)\n\n${bindSection}`);

  const content = sections.join("\n\n");
  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = validationRows.length + recordRows.length;
  const shownItems = Math.min(validationRows.length, maxResults) + Math.min(recordRows.length, maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Zone status values: active = ready for nameserver cutover, pending = awaiting DNS verification, initializing = being provisioned, moved = zone moved to another account",
    "TTL values are in seconds (1 = automatic, Cloudflare-managed TTL)",
    "Proxied records (orange cloud) route traffic through Cloudflare edge; DNS-only records (grey cloud) resolve directly to origin IP",
    "Nameservers shown are Cloudflare-assigned — update your registrar to these values to complete nameserver cutover",
  ];
  if (summary.not_active_count > 0) hints.push(`${summary.not_active_count} zone(s) are NOT active — switching nameservers now will cause DNS resolution failures for these domains`);
  if (summary.no_go_count > 0) hints.push(`${summary.no_go_count} domain(s) assessed NO-GO — resolve all inactive zones before proceeding with nameserver cutover`);
  if (summary.go_count === summary.total_domains && summary.total_domains > 0) hints.push(`All ${summary.total_domains} domain(s) are active with records imported — safe to proceed with nameserver cutover`);
  if (migrationReport.some(z => z.record_count === 0 && z.status !== "zone_not_found")) hints.push("One or more active zones have zero DNS records — verify that the DNS record import completed successfully before cutover");

  return { content: trimmed, hints, pagination };
};

void DnsMigrationValidationInput;
