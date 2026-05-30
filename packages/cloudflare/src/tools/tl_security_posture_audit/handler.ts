// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { SecurityPostureAuditInput } from "./schema.js";
import type {
  SecurityPostureAuditParams,
  ZoneRecord,
  CertPack,
  RulesetRecord,
  ListRecord,
  CertAuditRow,
  WafCoverageRow,
  ListAuditRow,
  ComplianceSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

void SecurityPostureAuditInput;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  params: SecurityPostureAuditParams,
): Promise<CloudflareResponse<ZoneRecord[]>> {
  const queryParams: Record<string, string> = {
    "account.id": params.account_id,
  };
  if (params.zone_name_filter) queryParams.name = params.zone_name_filter;
  if (params.per_page) queryParams.per_page = String(params.per_page);
  return ctx.provider.get<ZoneRecord[]>("/zones", queryParams);
}

async function fetchCertificatePacks(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<CertPack[]>> {
  return ctx.provider.get<CertPack[]>(`/zones/${zoneId}/ssl/certificate_packs`);
}

async function fetchRulesets(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<RulesetRecord[]>> {
  return ctx.provider.get<RulesetRecord[]>(`/zones/${zoneId}/rulesets`);
}

async function fetchAccountLists(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<ListRecord[]>> {
  return ctx.provider.get<ListRecord[]>(`/accounts/${accountId}/rules/lists`);
}

// ─── Per-zone fetch with error isolation ─────────────────────────

async function fetchZoneCerts(
  ctx: ToolContext<CloudflareClient>,
  zones: ZoneRecord[],
): Promise<Map<string, CertPack[]>> {
  const certsByZone = new Map<string, CertPack[]>();
  const CONCURRENCY = 5;
  for (let i = 0; i < zones.length; i += CONCURRENCY) {
    const batch = zones.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map((z) => fetchCertificatePacks(ctx, z.id)),
    );
    results.forEach((r, idx) => {
      const zoneId = batch[idx]!.id;
      certsByZone.set(zoneId, r.status === "fulfilled" ? (r.value.result ?? []) : []);
    });
  }
  return certsByZone;
}

async function fetchZoneRulesets(
  ctx: ToolContext<CloudflareClient>,
  zones: ZoneRecord[],
): Promise<Map<string, RulesetRecord[]>> {
  const rulesetsByZone = new Map<string, RulesetRecord[]>();
  const CONCURRENCY = 5;
  for (let i = 0; i < zones.length; i += CONCURRENCY) {
    const batch = zones.slice(i, i + CONCURRENCY);
    const results = await Promise.allSettled(
      batch.map((z) => fetchRulesets(ctx, z.id)),
    );
    results.forEach((r, idx) => {
      const zoneId = batch[idx]!.id;
      rulesetsByZone.set(zoneId, r.status === "fulfilled" ? (r.value.result ?? []) : []);
    });
  }
  return rulesetsByZone;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeCertAuditRows(
  zones: ZoneRecord[],
  certsByZone: Map<string, CertPack[]>,
  expiryWindowDays: number,
): CertAuditRow[] {
  const rows: CertAuditRow[] = [];
  for (const zone of zones) {
    const packs = certsByZone.get(zone.id) ?? [];
    for (const pack of packs) {
      for (const cert of pack.certificates) {
        const daysUntilExpiry = Math.floor(
          (new Date(cert.expires_on).getTime() - Date.now()) / 86400000,
        );
        let expiryStatus: string;
        if (daysUntilExpiry < 0) {
          expiryStatus = "EXPIRED";
        } else if (daysUntilExpiry < expiryWindowDays) {
          expiryStatus = "CRITICAL";
        } else {
          expiryStatus = "OK";
        }
        rows.push({
          zone_name: zone.name,
          zone_id: zone.id,
          cert_id: cert.id,
          cert_type: pack.type,
          hosts: pack.hosts.join(", "),
          expires_on: cert.expires_on,
          days_until_expiry: daysUntilExpiry,
          expiry_status: expiryStatus,
        });
      }
    }
  }
  return rows;
}

function computeWafCoverageRows(
  zones: ZoneRecord[],
  rulesetsByZone: Map<string, RulesetRecord[]>,
): WafCoverageRow[] {
  return zones.map((zone) => {
    const rulesets = rulesetsByZone.get(zone.id) ?? [];
    const wafRulesets = rulesets.filter(
      (r) =>
        r.phase === "http_request_firewall_managed" ||
        r.phase === "http_request_firewall_custom",
    );
    const hasManagedWaf = wafRulesets.some(
      (r) => r.phase === "http_request_firewall_managed",
    );
    const hasCustomWaf = wafRulesets.some(
      (r) => r.phase === "http_request_firewall_custom",
    );
    const wafCoverageStatus =
      hasManagedWaf && hasCustomWaf
        ? "FULL"
        : hasManagedWaf || hasCustomWaf
          ? "PARTIAL"
          : "NONE";
    return {
      zone_name: zone.name,
      zone_id: zone.id,
      ruleset_count: String(rulesets.length),
      waf_rulesets_summary: wafRulesets.map((r) => r.name).join("; "),
      has_managed_waf: String(hasManagedWaf),
      has_custom_waf: String(hasCustomWaf),
      waf_coverage_status: wafCoverageStatus,
    };
  });
}

function computeListAuditRows(lists: ListRecord[]): ListAuditRow[] {
  return lists.map((list) => {
    const daysSinceModified = Math.floor(
      (Date.now() - new Date(list.modified_on).getTime()) / 86400000,
    );
    const stalenessStatus = daysSinceModified > 90 ? "STALE" : "CURRENT";
    return {
      name: list.name,
      kind: list.kind,
      num_items: String(list.num_items),
      num_referencing_filters: String(list.num_referencing_filters),
      modified_on: list.modified_on,
      days_since_modified: String(daysSinceModified),
      staleness_status: stalenessStatus,
    };
  });
}

function deriveComplianceSummary(
  certAuditRows: CertAuditRow[],
  wafCoverageRows: WafCoverageRow[],
  listAuditRows: ListAuditRow[],
  totalZones: number,
): ComplianceSummary {
  return {
    expired_certs: certAuditRows.filter((r) => r.expiry_status === "EXPIRED").length,
    expiring_certs: certAuditRows.filter((r) => r.expiry_status === "CRITICAL").length,
    zones_no_waf: wafCoverageRows.filter((r) => r.waf_coverage_status === "NONE").length,
    zones_partial_waf: wafCoverageRows.filter((r) => r.waf_coverage_status === "PARTIAL").length,
    stale_lists: listAuditRows.filter((r) => r.staleness_status === "STALE").length,
    total_zones: totalZones,
  };
}

const EXPIRY_ORDER: Record<string, number> = { EXPIRED: 0, CRITICAL: 1, OK: 2 };
const COVERAGE_ORDER: Record<string, number> = { NONE: 0, PARTIAL: 1, FULL: 2 };

function sortCertRows(rows: CertAuditRow[]): CertAuditRow[] {
  return [...rows].sort((a, b) => {
    const priorityDiff =
      (EXPIRY_ORDER[a.expiry_status] ?? 3) - (EXPIRY_ORDER[b.expiry_status] ?? 3);
    if (priorityDiff !== 0) return priorityDiff;
    return a.days_until_expiry - b.days_until_expiry;
  });
}

function sortWafRows(rows: WafCoverageRow[]): WafCoverageRow[] {
  return [...rows].sort((a, b) => {
    const priorityDiff =
      (COVERAGE_ORDER[a.waf_coverage_status] ?? 3) -
      (COVERAGE_ORDER[b.waf_coverage_status] ?? 3);
    if (priorityDiff !== 0) return priorityDiff;
    return a.zone_name.localeCompare(b.zone_name);
  });
}

// ─── Handler ─────────────────────────────────────────────────────

export const securityPostureAuditHandler = async (
  params: SecurityPostureAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // ── Step 1: Fetch zones (CRITICAL) ──────────────────────────
  const zonesResponse = await fetchZones(ctx, params);
  let zones: ZoneRecord[] = zonesResponse.result ?? [];

  // t1: Apply zone_name_filter if provided
  if (params.zone_name_filter) {
    const filterLower = params.zone_name_filter.toLowerCase();
    zones = zones.filter((z) => z.name.toLowerCase().includes(filterLower));
  }

  if (!zones || zones.length === 0) {
    throw noDataError("Zone", "no zones found matching filter");
  }

  // ── Step 2: Fetch account lists + per-zone data ──────────────
  const expiryWindowDays = params.expiry_window_days ?? 30;
  const isTlsAudit = params.audit_type === "tls_certificates";
  const isWafAudit = params.audit_type === "waf_coverage";

  const [listsResult, certsByZone, rulesetsByZone] =
    await Promise.allSettled([
      fetchAccountLists(ctx, params.account_id),
      isTlsAudit
        ? fetchZoneCerts(ctx, zones)
        : Promise.resolve(new Map<string, CertPack[]>()),
      isWafAudit
        ? fetchZoneRulesets(ctx, zones)
        : Promise.resolve(new Map<string, RulesetRecord[]>()),
    ]);

  const degraded: string[] = [];

  const lists: ListRecord[] =
    listsResult.status === "fulfilled"
      ? (listsResult.value instanceof Map ? [] : (listsResult.value.result ?? []))
      : [];
  if (listsResult.status === "rejected") degraded.push("List");

  const resolvedCertsByZone: Map<string, CertPack[]> =
    certsByZone.status === "fulfilled"
      ? certsByZone.value
      : new Map<string, CertPack[]>();
  if (certsByZone.status === "rejected") degraded.push("SslCertificate");

  const resolvedRulesetsByZone: Map<string, RulesetRecord[]> =
    rulesetsByZone.status === "fulfilled"
      ? rulesetsByZone.value
      : new Map<string, RulesetRecord[]>();
  if (rulesetsByZone.status === "rejected") degraded.push("Ruleset");

  // ── Step 3: Transform ────────────────────────────────────────
  const certAuditRowsRaw = computeCertAuditRows(zones, resolvedCertsByZone, expiryWindowDays);
  const certAuditRowsSorted = sortCertRows(certAuditRowsRaw);

  const wafCoverageRowsRaw = computeWafCoverageRows(zones, resolvedRulesetsByZone);
  const wafCoverageRowsSorted = sortWafRows(wafCoverageRowsRaw);

  const listAuditRows = computeListAuditRows(lists);

  const summary = deriveComplianceSummary(
    certAuditRowsRaw,
    wafCoverageRowsRaw,
    listAuditRows,
    zones.length,
  );

  // ── Step 4: Format output ────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);

  // Compliance Summary (KV_PAIRS)
  const summaryLines = [
    `Total Zones: ${summary.total_zones}`,
    `Expired Certificates: ${summary.expired_certs}`,
    `Certificates Expiring Soon: ${summary.expiring_certs}`,
    `Zones Without WAF: ${summary.zones_no_waf}`,
    `Zones With Partial WAF: ${summary.zones_partial_waf}`,
    `Stale IP/ASN Lists: ${summary.stale_lists}`,
  ].join("\n");

  const contextLine = `Security ${params.audit_type} audit for account ${params.account_id} — ${summary.total_zones} zones assessed, ${summary.expired_certs} expired certs, ${summary.zones_no_waf} zones without WAF`;

  const sections: string[] = [`## Compliance Summary\n${summaryLines}`];

  // Certificate Expiration Status (TABLE)
  if (certAuditRowsSorted.length > 0) {
    const certMaxResults = getMaxResults("concise");
    const certShown = certAuditRowsSorted.slice(0, certMaxResults);
    const certHeaders = ["Zone", "Certificate Type", "Hosts", "Expires On", "Days Until Expiry", "Status"];
    const certCsvRows: Record<string, string>[] = certShown.map((r) => ({
      "Zone": r.zone_name,
      "Certificate Type": r.cert_type,
      "Hosts": r.hosts,
      "Expires On": r.expires_on,
      "Days Until Expiry": String(r.days_until_expiry),
      "Status": r.expiry_status,
    }));
    const certCsv = formatCSV(certHeaders, certCsvRows);
    sections.push(`## Certificate Expiration Status\n${certCsv}`);
  }

  // WAF Ruleset Coverage (TABLE)
  if (wafCoverageRowsSorted.length > 0) {
    const wafMaxResults = getMaxResults("concise");
    const wafShown = wafCoverageRowsSorted.slice(0, wafMaxResults);
    const wafHeaders = ["Zone", "Total Rulesets", "WAF Rulesets", "Managed WAF", "Custom WAF", "Coverage Status"];
    const wafCsvRows: Record<string, string>[] = wafShown.map((r) => ({
      "Zone": r.zone_name,
      "Total Rulesets": r.ruleset_count,
      "WAF Rulesets": r.waf_rulesets_summary,
      "Managed WAF": r.has_managed_waf,
      "Custom WAF": r.has_custom_waf,
      "Coverage Status": r.waf_coverage_status,
    }));
    const wafCsv = formatCSV(wafHeaders, wafCsvRows);
    sections.push(`## WAF Ruleset Coverage\n${wafCsv}`);
  }

  // IP/ASN List Inventory (TABLE)
  if (listAuditRows.length > 0) {
    const listMaxResults = getMaxResults("concise");
    const listShown = listAuditRows.slice(0, listMaxResults);
    const listHeaders = ["Name", "Kind", "Items", "Referencing Filters", "Last Modified", "Staleness"];
    const listCsvRows: Record<string, string>[] = listShown.map((r) => ({
      "Name": r.name,
      "Kind": r.kind,
      "Items": r.num_items,
      "Referencing Filters": r.num_referencing_filters,
      "Last Modified": r.modified_on,
      "Staleness": r.staleness_status,
    }));
    const listCsv = formatCSV(listHeaders, listCsvRows);
    sections.push(`## IP/ASN List Inventory\n${listCsv}`);
  }

  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const totalRows = certAuditRowsSorted.length + wafCoverageRowsSorted.length + listAuditRows.length;
  const maxR = getMaxResults("concise");
  const shownRows =
    Math.min(certAuditRowsSorted.length, maxR) +
    Math.min(wafCoverageRowsSorted.length, maxR) +
    Math.min(listAuditRows.length, maxR);

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, shownRows, 0,
  );

  // ── Step 5: Hints ────────────────────────────────────────────
  const hints: string[] = [
    "Certificate expiry_status values: EXPIRED = past expiry date; CRITICAL = expiring within threshold window; OK = valid and not near expiry",
    "WAF coverage_status values: FULL = both managed and custom WAF rulesets active; PARTIAL = one type active; NONE = no WAF rulesets configured",
    "Ruleset phases relevant to WAF: http_request_firewall_managed (Cloudflare managed WAF rules), http_request_firewall_custom (custom user-defined rules)",
    "List kind values: ip (IP addresses/CIDRs), redirect (URL redirects), hostname (hostnames), asn (autonomous system numbers)",
    "Firewall rules use Cloudflare wirefilter expression syntax; a rule with paused=true is inactive and does not enforce traffic policy",
  ];

  if (summary.expired_certs > 0) {
    hints.push(
      `${summary.expired_certs} certificates have already expired and require immediate renewal to maintain HTTPS coverage`,
    );
  }
  if (summary.expiring_certs > 0) {
    hints.push(
      `${summary.expiring_certs} certificates will expire within ${expiryWindowDays} days — schedule renewal before expiration to avoid service disruption`,
    );
  }
  if (summary.zones_no_waf > 0) {
    hints.push(
      `${summary.zones_no_waf} zones have no active WAF rulesets — these zones lack firewall protection and may fail PCI-DSS requirement 6.4`,
    );
  }
  if (summary.stale_lists > 0) {
    hints.push(
      `${summary.stale_lists} IP/ASN lists have not been updated in 90+ days — verify that list contents are current for compliance evidence`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
