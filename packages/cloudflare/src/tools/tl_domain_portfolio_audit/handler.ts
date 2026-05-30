import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { DomainPortfolioAuditInput } from "./schema.js";
import type {
  DomainPortfolioAuditParams,
  RegistrarDomainResult,
  ZoneResult,
  EnrichedDomain,
  CrossReferencedDomain,
  AnalyzedDomain,
  PortfolioSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError, sanitizeForError } from "../../adapter/cloudflare-errors.js";

void DomainPortfolioAuditInput; // imported for module consistency

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRegistrarDomains(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<RegistrarDomainResult[]> {
  const response = await ctx.provider.get<RegistrarDomainResult[]>(
    `/accounts/${accountId}/registrar/domains`,
  );
  return response.result ?? [];
}

async function fetchAllZones(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<ZoneResult[]> {
  const allZones: ZoneResult[] = [];
  let page = 1;
  while (true) {
    const response = await ctx.provider.get<ZoneResult[]>("/zones", {
      "account.id": accountId,
      page: String(page),
      per_page: "100",
    });
    const zones = response.result ?? [];
    allZones.push(...zones);
    const info = response.result_info;
    if (!zones.length || !info || allZones.length >= (info.total_count ?? 0)) break;
    page++;
  }
  return allZones;
}

async function fetchDomainDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domainName: string,
): Promise<RegistrarDomainResult | null> {
  try {
    const response = await ctx.provider.get<RegistrarDomainResult>(
      `/accounts/${accountId}/registrar/domains/${domainName}`,
    );
    return response.result ?? null;
  } catch {
    return null;
  }
}

async function fetchDomainDetailsInBatches(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domains: RegistrarDomainResult[],
): Promise<Map<string, RegistrarDomainResult>> {
  const detailMap = new Map<string, RegistrarDomainResult>();
  const batchSize = 5;
  for (let i = 0; i < domains.length; i += batchSize) {
    const batch = domains.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map(d => fetchDomainDetail(ctx, accountId, d.name)),
    );
    for (let j = 0; j < batch.length; j++) {
      const r = results[j];
      const batchItem = batch[j];
      if (r !== undefined && batchItem !== undefined && r.status === "fulfilled" && r.value !== null) {
        detailMap.set(batchItem.name, r.value);
      }
    }
  }
  return detailMap;
}

// ─── Transform helpers ───────────────────────────────────────────

function filterDomains(
  domains: RegistrarDomainResult[],
  domainNames?: string[],
): RegistrarDomainResult[] {
  if (!domainNames || domainNames.length === 0) return domains;
  const lower = new Set(domainNames.map(n => n.toLowerCase()));
  return domains.filter(d => lower.has(d.name.toLowerCase()));
}

function buildZoneMap(zones: ZoneResult[]): Map<string, ZoneResult> {
  const map = new Map<string, ZoneResult>();
  for (const zone of zones) {
    map.set(zone.name.toLowerCase(), zone);
  }
  return map;
}

function enrichDomains(
  domains: RegistrarDomainResult[],
  detailMap: Map<string, RegistrarDomainResult>,
): EnrichedDomain[] {
  return domains.map(domain => {
    const detail = detailMap.get(domain.name);
    if (!detail) return { ...domain, detail_available: false };
    return {
      ...domain,
      transfer_in: detail.transfer_in,
      registrant_contact: detail.registrant_contact,
      detail_available: true,
    };
  });
}

function crossReferenceZones(
  domains: EnrichedDomain[],
  zoneMap: Map<string, ZoneResult>,
): CrossReferencedDomain[] {
  return domains.map(domain => {
    const zone = zoneMap.get(domain.name.toLowerCase());
    return {
      ...domain,
      has_active_zone: zone !== undefined,
      zone_status: zone?.status ?? null,
      zone_id: zone?.id ?? null,
      is_orphaned: zone === undefined,
    };
  });
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeDaysUntilExpiry(expiresAt: string): number | null {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (isNaN(ms)) return null;
  return Math.floor(ms / 86400000);
}

function computeTransferBlockers(domain: CrossReferencedDomain): string[] {
  const blockers: string[] = [];
  if (domain.locked) blockers.push("domain_locked");
  if (domain.transfer_in?.disable_privacy !== true) blockers.push("privacy_not_disabled");
  if (!domain.transfer_in?.enter_auth_code) blockers.push("auth_code_missing");
  if (domain.transfer_in?.accept_foa !== true) blockers.push("foa_not_accepted");
  return blockers;
}

function computeAnalysis(
  domains: CrossReferencedDomain[],
  params: DomainPortfolioAuditParams,
): AnalyzedDomain[] {
  const threshold = params.expiration_threshold_days ?? 30;
  return domains.map(domain => {
    const daysUntilExpiry = computeDaysUntilExpiry(domain.expires_at);
    const transferBlockers = computeTransferBlockers(domain);
    return {
      ...domain,
      days_until_expiry: daysUntilExpiry,
      transfer_status: domain.transfer_in?.status ?? "unknown",
      whois_compliant:
        domain.locked === false &&
        domain.transfer_in?.disable_privacy === true &&
        !!domain.transfer_in?.enter_auth_code,
      transfer_blockers: transferBlockers,
      has_transfer_blockers: transferBlockers.length > 0,
      expiry_risk: daysUntilExpiry !== null && daysUntilExpiry < threshold,
      auto_renewal_disabled: domain.auto_renew === false,
    };
  });
}

function computeSummary(domains: AnalyzedDomain[], auditMode: string): PortfolioSummary {
  const orphanedCount = domains.filter(d => d.is_orphaned).length;
  return {
    total_domains: domains.length,
    orphaned_count: orphanedCount,
    estimated_cost_savings: `~$${orphanedCount * 10}/year`,
    transfer_in_progress_count: domains.filter(
      d => d.transfer_status !== "complete" && d.transfer_status !== "unknown",
    ).length,
    blocked_count: domains.filter(d => d.has_transfer_blockers).length,
    compliant_count: domains.filter(d => d.whois_compliant).length,
    expiry_risk_count: domains.filter(d => d.expiry_risk).length,
    auto_renewal_disabled_count: domains.filter(d => d.auto_renewal_disabled).length,
    healthy_count: auditMode === "renewal"
      ? domains.filter(d => !d.expiry_risk && !d.auto_renewal_disabled && !d.is_orphaned).length
      : 0,
  };
}

function sortDomains(domains: AnalyzedDomain[], auditMode: string): AnalyzedDomain[] {
  return [...domains].sort((a, b) => {
    if (auditMode === "transfer") {
      if (a.has_transfer_blockers !== b.has_transfer_blockers) {
        return a.has_transfer_blockers ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    }
    if (a.days_until_expiry === null && b.days_until_expiry === null) return a.name.localeCompare(b.name);
    if (a.days_until_expiry === null) return 1;
    if (b.days_until_expiry === null) return -1;
    if (a.days_until_expiry !== b.days_until_expiry) return a.days_until_expiry - b.days_until_expiry;
    return a.name.localeCompare(b.name);
  });
}

// ─── Output helpers ──────────────────────────────────────────────

function deriveInventoryFlags(domain: AnalyzedDomain): string {
  const flags: string[] = [];
  if (domain.is_orphaned) flags.push("orphaned");
  if (domain.has_transfer_blockers) flags.push("blocked");
  if (domain.expiry_risk) flags.push("expiry_risk");
  if (domain.auto_renewal_disabled) flags.push("no_auto_renew");
  if (!domain.detail_available) flags.push("partial_data");
  return flags.join(", ") || "none";
}

function buildActionItemRows(domains: AnalyzedDomain[], auditMode: string): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  for (const d of domains) {
    if (auditMode === "transfer") {
      if (d.has_transfer_blockers) {
        rows.push({ "Domain": d.name, "Issue": "transfer_blockers", "Details": d.transfer_blockers.join(", "), "Priority": "high" });
      }
      if (d.is_orphaned) {
        rows.push({ "Domain": d.name, "Issue": "orphaned_registration", "Details": "No active Cloudflare zone found", "Priority": "low" });
      }
    } else {
      if (d.expiry_risk) {
        rows.push({ "Domain": d.name, "Issue": "expiry_risk", "Details": `Expires in ${d.days_until_expiry} days`, "Priority": "critical" });
      }
      if (d.auto_renewal_disabled) {
        rows.push({ "Domain": d.name, "Issue": "auto_renewal_disabled", "Details": d.expires_at ? `Expires: ${d.expires_at.split("T")[0]}` : "Expiry unknown", "Priority": "medium" });
      }
      if (d.is_orphaned) {
        rows.push({ "Domain": d.name, "Issue": "orphaned_registration", "Details": "No active Cloudflare zone found", "Priority": "low" });
      }
    }
  }
  return rows;
}

function formatPortfolioSummary(summary: PortfolioSummary, auditMode: string): string {
  const lines = [
    `Total Domains: ${summary.total_domains}`,
    `Orphaned Registrations: ${summary.orphaned_count}`,
    `Estimated Cost Savings: ${summary.estimated_cost_savings} (rough estimate at $10/domain/year)`,
  ];
  if (auditMode === "transfer") {
    lines.push(`Transfers In Progress: ${summary.transfer_in_progress_count}`);
    lines.push(`Blocked Transfers: ${summary.blocked_count}`);
    lines.push(`WHOIS Compliant: ${summary.compliant_count}`);
  } else {
    lines.push(`Expiry Risk (within threshold): ${summary.expiry_risk_count}`);
    lines.push(`Auto-Renewal Disabled: ${summary.auto_renewal_disabled_count}`);
    lines.push(`Healthy Domains: ${summary.healthy_count}`);
  }
  return lines.join("\n");
}

function buildContent(
  shown: AnalyzedDomain[],
  summary: PortfolioSummary,
  params: DomainPortfolioAuditParams,
  actionRequired: number,
): string {
  const inventoryRows: Record<string, string>[] = shown.map(d => ({
    "Domain": d.name,
    "Status": d.status,
    "Expires (Days)": d.days_until_expiry !== null ? String(d.days_until_expiry) : "N/A",
    "Auto-Renew": d.auto_renew ? "Yes" : "No",
    "Zone Status": d.zone_status ?? "none",
    "Flags": deriveInventoryFlags(d),
  }));
  const actionRows = buildActionItemRows(shown, params.audit_mode);
  const contextLine = `Portfolio audit for account ${params.account_id} — ${params.audit_mode} mode — ${summary.total_domains} registered domains, ${actionRequired} requiring action`;
  const inventoryCsv = formatCSV(
    ["Domain", "Status", "Expires (Days)", "Auto-Renew", "Zone Status", "Flags"],
    inventoryRows,
  );
  const actionCsv = formatCSV(
    ["Domain", "Issue", "Details", "Priority"],
    actionRows,
  );
  return [
    contextLine, "",
    "## Portfolio Summary",
    formatPortfolioSummary(summary, params.audit_mode), "",
    "## Domain Inventory",
    inventoryCsv, "",
    "## Action Items",
    actionCsv,
  ].join("\n");
}

function buildHints(
  summary: PortfolioSummary,
  params: DomainPortfolioAuditParams,
  detailUnavailableCount: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Domain status values: registered=active and managed by Cloudflare Registrar, pending_transfer=transfer in progress, transfer_failed=transfer blocked by missing prerequisites",
    "Zone status active=DNS served by Cloudflare and nameserver delegation confirmed; pending=awaiting nameserver update; inactive=zone exists but DNS not routing through Cloudflare",
    "Orphaned registrations are domains registered with Cloudflare Registrar that have no corresponding active Cloudflare zone — candidates for decommission or zone creation",
    "Transfer blockers: domain_locked (must be unlocked 5 days before transfer), auth_code_missing (EPP auth code required), privacy_not_disabled (WHOIS privacy must be disabled), foa_not_accepted (Form of Authorization not accepted)",
  ];
  if (summary.orphaned_count > 0) {
    hints.push(`${summary.orphaned_count} domains registered with Cloudflare Registrar have no active Cloudflare zone — review for decommission or zone provisioning (estimated savings: ${summary.estimated_cost_savings} if decommissioned)`);
  }
  if (summary.auto_renewal_disabled_count > 0 && params.audit_mode === "renewal") {
    hints.push(`${summary.auto_renewal_disabled_count} domains have auto-renewal disabled — confirm manual renewal is planned before each domain's expiry date to prevent accidental expiration`);
  }
  if (summary.blocked_count > 0 && params.audit_mode === "transfer") {
    hints.push(`${summary.blocked_count} domains have unresolved transfer blockers — resolve WHOIS lock, auth codes, and privacy settings before initiating transfer or the registrar will reject the request`);
  }
  if (summary.expiry_risk_count > 0 && params.audit_mode === "renewal") {
    hints.push(`${summary.expiry_risk_count} domains expiring within ${params.expiration_threshold_days} days — prioritize renewal queue to avoid domain loss and potential hijacking`);
  }
  if (detailUnavailableCount > 0) {
    hints.push(`${detailUnavailableCount} domains could not be fully enriched (GET_ONE failed) — transfer and renewal fields for these domains are based on list data only and may be incomplete`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const domainPortfolioAuditHandler = async (
  params: DomainPortfolioAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  if (params.audit_mode !== "transfer" && params.audit_mode !== "renewal") {
    throw new Error(`Invalid audit_mode '${sanitizeForError(String(params.audit_mode))}'. Must be 'transfer' or 'renewal'.`);
  }

  const [c1Result, c2Result] = await Promise.allSettled([
    fetchRegistrarDomains(ctx, params.account_id),
    fetchAllZones(ctx, params.account_id),
  ]);

  if (c1Result.status === "rejected") throw noDataError("RegistrarDomain", "account registrar domains");
  const rawDomains = c1Result.value;
  if (rawDomains.length === 0) throw noDataError("RegistrarDomain", "no domains found");

  const degraded: string[] = [];
  const rawZones = c2Result.status === "fulfilled" ? c2Result.value : [];
  if (c2Result.status === "rejected") degraded.push("Zone");

  const filtered = filterDomains(rawDomains, params.domain_names);
  const zoneMap = buildZoneMap(rawZones);
  const detailMap = await fetchDomainDetailsInBatches(ctx, params.account_id, filtered);
  const enriched = enrichDomains(filtered, detailMap);
  const crossRef = crossReferenceZones(enriched, zoneMap);
  const analyzed = computeAnalysis(crossRef, params);
  const summary = computeSummary(analyzed, params.audit_mode);
  const sorted = sortDomains(analyzed, params.audit_mode);

  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(0, maxResults);

  const actionRequired = analyzed.filter(d =>
    params.audit_mode === "transfer"
      ? d.has_transfer_blockers || d.is_orphaned
      : d.expiry_risk || d.auto_renewal_disabled || d.is_orphaned,
  ).length;

  const content = buildContent(shown, summary, params, actionRequired);
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, 0);

  const detailUnavailableCount = analyzed.filter(d => !d.detail_available).length;
  const hints = buildHints(summary, params, detailUnavailableCount, degraded);

  return { content: trimmed, hints, pagination };
};
