import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { SslCertHealthInput } from "./schema.js";
import type {
  SslCertHealthParams,
  DomainRecord,
  DomainConfigResponse,
  CertificateResponse,
  DomainWithConfig,
  CertHealthRecord,
  HealthSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { noDataError, validateRequiredString } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDomains(
  ctx: ToolContext<VercelClient>,
  params: { team_id?: string },
): Promise<{ domains: DomainRecord[]; pagination: { count: number; next: string | null } }> {
  const q: Record<string, string> = { limit: "100" };
  if (params.team_id) q["teamId"] = params.team_id;
  return ctx.provider.get("/v5/domains", q);
}

async function fetchDomainConfig(
  ctx: ToolContext<VercelClient>,
  domainName: string,
  teamId?: string,
): Promise<DomainConfigResponse> {
  const q: Record<string, string> = {};
  if (teamId) q["teamId"] = teamId;
  return ctx.provider.get(`/v6/domains/${domainName}/config`, q);
}

async function fetchCertificate(
  ctx: ToolContext<VercelClient>,
  certId: string,
  teamId?: string,
): Promise<CertificateResponse> {
  const q: Record<string, string> = {};
  if (teamId) q["teamId"] = teamId;
  return ctx.provider.get(`/v8/certs/${certId}`, q);
}

// ─── Transformation helpers ───────────────────────────────────────

function filterDomains(domains: DomainRecord[], params: SslCertHealthParams): DomainRecord[] {
  if (params.mode === "incident" && params.domain_name) {
    const filtered = domains.filter(d => d.name === params.domain_name);
    if (filtered.length === 0) {
      throw noDataError("Domain", `domain_name=${params.domain_name}`);
    }
    return filtered;
  }
  return domains;
}

async function fetchDomainConfigs(
  ctx: ToolContext<VercelClient>,
  domains: DomainRecord[],
  teamId?: string,
): Promise<DomainWithConfig[]> {
  const results = await Promise.allSettled(
    domains.map(d => fetchDomainConfig(ctx, d.name, teamId)),
  );
  return domains.map((d, i) => {
    const r = results[i];
    if (!r || r.status === "rejected") {
      return { ...d, config_cert_id: null, misconfigured: false };
    }
    const cfg = r.value;
    const certs = cfg.certs ?? [];
    const config_cert_id = certs.length > 0 ? (certs[0]?.id ?? null) : null;
    return { ...d, config_cert_id, misconfigured: cfg.misconfigured ?? false };
  });
}

async function fetchCertMap(
  ctx: ToolContext<VercelClient>,
  domains: DomainWithConfig[],
  teamId?: string,
): Promise<Map<string, CertificateResponse | null>> {
  const needingCerts = domains.filter(d => d.config_cert_id !== null);
  const results = await Promise.allSettled(
    needingCerts.map(d => fetchCertificate(ctx, d.config_cert_id!, teamId)),
  );
  const certMap = new Map<string, CertificateResponse | null>();
  needingCerts.forEach((d, i) => {
    const r = results[i];
    certMap.set(d.config_cert_id!, r?.status === "fulfilled" ? r.value : null);
  });
  return certMap;
}

// ─── Compute helpers ──────────────────────────────────────────────

function computeDaysUntilExpiry(expiration: string | null): number | null {
  if (!expiration) return null;
  return Math.floor((new Date(expiration).getTime() - Date.now()) / 86400000);
}

function deriveHealthStatus(days: number | null, threshold: number): string {
  if (days === null) return "UNPROVISIONED";
  if (days < 0) return "EXPIRED";
  if (days < 7) return "CRITICAL";
  if (days <= threshold) return "WARNING";
  return "OK";
}

function buildHealthRecords(
  domains: DomainWithConfig[],
  certMap: Map<string, CertificateResponse | null>,
  threshold: number,
): CertHealthRecord[] {
  return domains.map(d => {
    let expiration: string | null = null;
    let auto_renew = false;
    let cns: string[] = [];
    let cert_id: string | null = null;
    if (d.config_cert_id !== null) {
      const cert = certMap.get(d.config_cert_id) ?? null;
      if (cert) {
        expiration = cert.expiration;
        auto_renew = cert.autoRenew;
        cns = cert.cns;
        cert_id = cert.id;
      }
    }
    const days_until_expiry = computeDaysUntilExpiry(expiration);
    const health_status = deriveHealthStatus(days_until_expiry, threshold);
    return {
      name: d.name,
      misconfigured: d.misconfigured,
      config_cert_id: d.config_cert_id,
      cert_id,
      cns,
      expiration,
      auto_renew,
      days_until_expiry,
      health_status,
    };
  });
}

function computeHealthSummary(records: CertHealthRecord[]): HealthSummary {
  return {
    expiredCount: records.filter(r => r.health_status === "EXPIRED").length,
    criticalCount: records.filter(r => r.health_status === "CRITICAL").length,
    warningCount: records.filter(r => r.health_status === "WARNING").length,
    okCount: records.filter(r => r.health_status === "OK").length,
    unprovisionedCount: records.filter(r => r.health_status === "UNPROVISIONED").length,
    totalCount: records.length,
  };
}

// ─── Handler ──────────────────────────────────────────────────────

export const sslCertHealthHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SslCertHealthParams;
  validateRequiredString(params.mode, "mode");
  const threshold = params.expiry_threshold_days ?? 30;

  // Step 1 + t1: Fetch and filter domains
  const domainsResponse = await fetchDomains(ctx, params);
  const allDomains = domainsResponse.domains ?? [];
  if (allDomains.length === 0) {
    throw noDataError("Domain", "domain list");
  }
  const filteredDomains = filterDomains(allDomains, params);

  // Step 2 + t2: Fetch configs (c2) and enrich
  const domainsWithConfig = await fetchDomainConfigs(ctx, filteredDomains, params.team_id);

  // Step 3 + t3: Fetch certs (c3) and build map
  const certMap = await fetchCertMap(ctx, domainsWithConfig, params.team_id);

  // t4: Build health records
  const certHealthRecords = buildHealthRecords(domainsWithConfig, certMap, threshold);

  // t5: Aggregate summary
  const summary = computeHealthSummary(certHealthRecords);

  // t6: Sort by days_until_expiry ASC, nulls last
  const sorted = [...certHealthRecords].sort((a, b) => {
    const aKey = a.days_until_expiry === null ? Infinity : a.days_until_expiry;
    const bKey = b.days_until_expiry === null ? Infinity : b.days_until_expiry;
    return aKey - bKey;
  });

  // Decode cursor → offset
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(pageOffset, pageOffset + maxResults);

  const summaryKV = [
    `Total: ${summary.totalCount}`,
    `OK: ${summary.okCount}`,
    `Warning: ${summary.warningCount}`,
    `Critical: ${summary.criticalCount}`,
    `Expired: ${summary.expiredCount}`,
    `Unprovisioned: ${summary.unprovisionedCount}`,
  ].join("\n");

  const contextLine = `SSL certificate health across ${summary.totalCount} domain(s) — ${summary.criticalCount} critical, ${summary.warningCount} warning, ${summary.expiredCount} expired`;

  const headers = ["Domain", "Expiry Date", "Days Left", "Health Status", "Auto-Renew", "CNs", "Misconfigured"];
  const rows: Record<string, string>[] = shown.map(r => ({
    "Domain": r.name,
    "Expiry Date": r.expiration ?? "N/A",
    "Days Left": r.days_until_expiry !== null ? String(r.days_until_expiry) : "N/A",
    "Health Status": r.health_status,
    "Auto-Renew": r.auto_renew ? "yes" : "no",
    "CNs": r.cns.join(", "),
    "Misconfigured": r.misconfigured ? "yes" : "no",
  }));

  const content = `${contextLine}\n\n**Certificate Health Summary**\n${summaryKV}\n\n**Domain Certificate Status**\n${formatCSV(headers, rows)}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown.length, pageOffset);
  const nextOffset = pageOffset + shown.length;
  const finalPagination = nextOffset < total
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // Hints
  const hints: string[] = [
    "Health status thresholds: OK (>threshold days), WARNING (7 to threshold days), CRITICAL (<7 days), EXPIRED (<0 days), UNPROVISIONED (no cert assigned)",
    "autoRenew=false certificates require manual renewal action before expiry — Vercel will not renew these automatically",
    "Vercel auto-manages Let's Encrypt certificates (autoRenew=true); custom certificates must be manually uploaded via PUT /v8/certs",
  ];
  if (summary.expiredCount > 0) hints.push(`${summary.expiredCount} certificate(s) have already expired — HTTPS will fail for these domains immediately`);
  if (summary.criticalCount > 0) hints.push(`${summary.criticalCount} certificate(s) expire within 7 days — initiate renewal or upload now`);
  if (summary.warningCount > 0) hints.push(`${summary.warningCount} certificate(s) expire within ${threshold} days — schedule renewal`);
  if (summary.unprovisionedCount > 0) hints.push(`${summary.unprovisionedCount} domain(s) have no SSL certificate assigned — HTTPS may not be available`);

  return { content: trimmed, hints, pagination: finalPagination };
};

void SslCertHealthInput;
