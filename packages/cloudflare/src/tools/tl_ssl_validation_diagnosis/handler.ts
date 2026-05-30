import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  SslValidationDiagnosisParams,
  CustomHostnameListItem,
  CustomHostnameDetailResult,
  CustomHostnameListResponse,
  CustomHostnameDetailResponse,
  AccountResponse,
  PendingHostname,
  EnrichedHostname,
  DiagnosedHostname,
  ScopeAssessment,
  AccountSslSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCustomHostnames(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  perPage: number,
): Promise<CustomHostnameListResponse> {
  const query: Record<string, string> = { per_page: String(perPage) };
  return (await ctx.provider.get<CustomHostnameListResponse["result"]>(
    `/zones/${zoneId}/custom_hostnames`, query,
  )) as unknown as CustomHostnameListResponse;
}

async function fetchCustomHostnameDetail(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  hostnameId: string,
): Promise<CustomHostnameDetailResponse> {
  return (await ctx.provider.get<CustomHostnameDetailResponse["result"]>(
    `/zones/${zoneId}/custom_hostnames/${hostnameId}`,
  )) as unknown as CustomHostnameDetailResponse;
}

async function fetchAccountDetails(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<AccountResponse> {
  return (await ctx.provider.get<AccountResponse["result"]>(
    `/accounts/${accountId}`,
  )) as unknown as AccountResponse;
}

async function fetchAllHostnameDetails(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  hostnames: PendingHostname[],
): Promise<Map<string, CustomHostnameDetailResult | null>> {
  const results = await Promise.allSettled(
    hostnames.map((h) => fetchCustomHostnameDetail(ctx, zoneId, h.id)),
  );
  const detailMap = new Map<string, CustomHostnameDetailResult | null>();
  for (let i = 0; i < hostnames.length; i++) {
    const r = results[i]!;
    const detail = r.status === "fulfilled" ? (r.value.result ?? null) : null;
    detailMap.set(hostnames[i]!.id, detail);
  }
  return detailMap;
}

// ─── Transformation helpers ──────────────────────────────────────

function filterPendingHostnames(
  hostnames: CustomHostnameListItem[],
  hostnameIds: string[] | null | undefined,
): PendingHostname[] {
  const filtered =
    hostnameIds && hostnameIds.length > 0
      ? hostnames.filter((h) => hostnameIds.includes(h.id))
      : hostnames.filter((h) => h.ssl.status === "pending_validation");
  return filtered.map((h) => ({
    id: h.id,
    hostname: h.hostname,
    ssl_status: h.ssl.status,
    ssl_method: h.ssl.method,
    ssl_type: h.ssl.type,
    created_at: h.created_at,
  }));
}

function mergeHostnameDetails(
  pending: PendingHostname[],
  detailMap: Map<string, CustomHostnameDetailResult | null>,
): EnrichedHostname[] {
  return pending.map((ph) => {
    const detail = detailMap.get(ph.id) ?? null;
    if (!detail) {
      return {
        id: ph.id,
        hostname: ph.hostname,
        ssl_status: ph.ssl_status,
        ssl_method: ph.ssl_method,
        ssl_type: ph.ssl_type,
        validation_errors: [],
        validation_records: [],
        custom_origin_server: null,
        ssl_detail_available: false,
      };
    }
    return {
      id: ph.id,
      hostname: ph.hostname,
      ssl_status: detail.ssl.status,
      ssl_method: detail.ssl.method,
      ssl_type: detail.ssl.type,
      validation_errors: detail.ssl.validation_errors ?? [],
      validation_records: detail.ssl.validation_records ?? [],
      custom_origin_server: detail.custom_origin_server ?? null,
      ssl_detail_available: true,
    };
  });
}

function computeRootCause(enriched: EnrichedHostname): DiagnosedHostname {
  const errors = enriched.validation_errors;
  const method = enriched.ssl_method;

  if (errors.some((e) => /CAA|certificate authority/i.test(e.message))) {
    return {
      ...enriched,
      root_cause: "CA_ISSUE",
      remediation_action:
        "Check CAA DNS records on tenant domain; ensure Cloudflare CA is permitted to issue certificates",
    };
  }
  if (method === "http" && errors.some((e) => /not found|unreachable|timeout|http/i.test(e.message))) {
    return {
      ...enriched,
      root_cause: "PLATFORM_CONFIG",
      remediation_action:
        "Verify fallback origin is reachable and serving HTTP validation token at /.well-known/pki-validation/",
    };
  }
  if (method === "txt" && errors.some((e) => /DNS|TXT|CNAME|record/i.test(e.message))) {
    const rec = enriched.validation_records[0];
    const recInfo = rec ? `${rec.txt_name} = ${rec.txt_value}` : "see validation_records";
    return {
      ...enriched,
      root_cause: "TENANT_DNS",
      remediation_action: `Tenant must add TXT/CNAME record: ${recInfo}`,
    };
  }
  if (errors.length === 0 && enriched.ssl_status === "pending_validation") {
    return {
      ...enriched,
      root_cause: "PENDING_PROVISIONING",
      remediation_action: "SSL validation is in progress; re-check in 15 minutes",
    };
  }
  return {
    ...enriched,
    root_cause: "UNKNOWN",
    remediation_action: `Review validation_errors manually: ${errors.map((e) => e.message).join("; ")}`,
  };
}

function computeScopeAssessment(diagnosed: DiagnosedHostname[]): ScopeAssessment {
  const total = diagnosed.length;
  const root_cause_counts: Record<string, number> = {};
  for (const h of diagnosed) {
    root_cause_counts[h.root_cause] = (root_cause_counts[h.root_cause] ?? 0) + 1;
  }
  const nonTenantCount = Object.entries(root_cause_counts)
    .filter(([k]) => k !== "TENANT_DNS" && k !== "PENDING_PROVISIONING")
    .reduce((sum, [, v]) => sum + v, 0);

  if (total > 0 && nonTenantCount / total > 0.5) {
    const topEntry = Object.entries(root_cause_counts)
      .filter(([k]) => k !== "TENANT_DNS" && k !== "PENDING_PROVISIONING")
      .reduce((a, b) => (a[1] >= b[1] ? a : b), ["", 0]);
    return {
      total_hostnames: total,
      root_cause_counts,
      scope: "SYSTEMATIC",
      systematic_root_cause: topEntry[0] || null,
    };
  }
  if (root_cause_counts["TENANT_DNS"] === total) {
    return { total_hostnames: total, root_cause_counts, scope: "ISOLATED", systematic_root_cause: null };
  }
  return { total_hostnames: total, root_cause_counts, scope: "MIXED", systematic_root_cause: null };
}

function extractAccountSslSummary(c3Response: AccountResponse | null): AccountSslSummary | null {
  if (!c3Response) return null;
  const { result } = c3Response;
  return {
    account_name: result.name,
    account_type: result.type,
    enforce_twofactor: result.settings?.enforce_twofactor ?? null,
    use_account_custom_ns_by_default: result.settings?.use_account_custom_ns_by_default ?? null,
    default_nameservers: result.settings?.default_nameservers ?? null,
  };
}

function sortHostnames(diagnosed: DiagnosedHostname[]): DiagnosedHostname[] {
  return [...diagnosed].sort((a, b) => {
    const causeCmp = a.root_cause.localeCompare(b.root_cause);
    return causeCmp !== 0 ? causeCmp : a.hostname.localeCompare(b.hostname);
  });
}

// ─── Output builders ─────────────────────────────────────────────

function buildContent(
  sorted: DiagnosedHostname[],
  maxResults: number,
  scopeAssessment: ScopeAssessment,
  accountSslSummary: AccountSslSummary | null,
  zoneId: string,
): string {
  const contextLine = `Showing ${scopeAssessment.total_hostnames} custom hostname(s) with SSL validation issues in zone ${zoneId} — scope: ${scopeAssessment.scope}`;

  const countStr = Object.entries(scopeAssessment.root_cause_counts)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  const scopeLines = [
    "## Scope Assessment",
    `Scope: ${scopeAssessment.scope}`,
    `Total Hostnames: ${scopeAssessment.total_hostnames}`,
    `Root Cause Counts: ${countStr}`,
  ];
  if (scopeAssessment.systematic_root_cause) {
    scopeLines.push(`Systematic Root Cause: ${scopeAssessment.systematic_root_cause}`);
  }

  const shown = sorted.slice(0, maxResults);
  const tableRows: Record<string, string>[] = shown.map((h) => ({
    "Hostname": h.hostname,
    "SSL Status": h.ssl_status,
    "Method": h.ssl_method,
    "Root Cause": h.root_cause,
    "Validation Error": h.validation_errors.map((e) => e.message).join("; "),
    "Remediation Action": h.remediation_action,
  }));
  const headers = ["Hostname", "SSL Status", "Method", "Root Cause", "Validation Error", "Remediation Action"];
  const csv = formatCSV(headers, tableRows);

  const accountLines = ["## Account SSL Settings"];
  if (accountSslSummary) {
    accountLines.push(
      `Account Name: ${accountSslSummary.account_name}`,
      `Account Type: ${accountSslSummary.account_type}`,
      `Enforce 2FA: ${accountSslSummary.enforce_twofactor ?? "N/A"}`,
      `Custom NS by Default: ${accountSslSummary.use_account_custom_ns_by_default ?? "N/A"}`,
      `Default Nameservers: ${accountSslSummary.default_nameservers ?? "N/A"}`,
    );
  } else {
    accountLines.push("Status: unavailable");
  }

  return [contextLine, "", scopeLines.join("\n"), "", "## Per-Hostname SSL Diagnosis", csv, "", accountLines.join("\n")].join("\n");
}

function buildHints(
  scopeAssessment: ScopeAssessment,
  diagnosed: DiagnosedHostname[],
  accountSslSummary: AccountSslSummary | null,
): string[] {
  const hints: string[] = [
    "SSL validation methods: txt (CNAME/TXT DNS record added by tenant), http (HTTP token served from fallback origin), email (domain owner email approval).",
    "SSL status values: pending_validation, pending_issuance, pending_deployment, active, deactivated, error.",
    "For TXT validation the tenant must add a CNAME or TXT DNS record at the name provided in validation_records[].txt_name pointing to validation_records[].txt_value.",
    "For HTTP validation Cloudflare fetches a token file from the fallback origin at /.well-known/pki-validation/ — the fallback origin must be reachable and return the correct token body.",
    "Full CA-level diagnosis (origin CA, mTLS, certificate authority policy) is outside this tool's scope — check SslCertificate entity in the web_application_security cluster separately.",
  ];
  if (scopeAssessment.scope === "SYSTEMATIC") {
    hints.push(
      `SYSTEMATIC issue detected: ${scopeAssessment.systematic_root_cause} affects ${scopeAssessment.total_hostnames} hostname(s) — this is likely a platform-side configuration problem, not individual tenant DNS misconfiguration.`,
    );
  }
  if (scopeAssessment.scope === "MIXED") {
    hints.push(
      "MIXED issue detected: platform-config problems and tenant DNS misconfigurations are present simultaneously — investigate each root cause group separately.",
    );
  }
  const caCount = diagnosed.filter((h) => h.root_cause === "CA_ISSUE").length;
  if (caCount > 0) {
    hints.push(
      `${caCount} hostname(s) blocked by a CA/CAA issue — verify CAA DNS records on those tenant domains permit Cloudflare to issue certificates.`,
    );
  }
  if (!accountSslSummary) {
    hints.push(
      "Account-level SSL settings could not be retrieved — systematic issue detection based on account configuration is unavailable for this diagnosis.",
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const sslValidationDiagnosisHandler = async (
  params: SslValidationDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch c1 (critical) and c3 (enrichment) in parallel
  const [c1Result, c3Result] = await Promise.allSettled([
    fetchCustomHostnames(ctx, params.zone_id, params.per_page ?? 50),
    fetchAccountDetails(ctx, params.account_id),
  ]);

  if (c1Result.status === "rejected") throw c1Result.reason as Error;
  const allHostnames = c1Result.value.result ?? [];

  // t1: Filter to pending_validation (or by hostname_ids)
  const pendingHostnames = filterPendingHostnames(allHostnames, params.hostname_ids);
  if (pendingHostnames.length === 0) throw noDataError("CustomHostname", "pending validation");

  // Step 2: Fetch c2 for each pending hostname in parallel
  const detailMap = await fetchAllHostnameDetails(ctx, params.zone_id, pendingHostnames);

  // t2: Merge enriched hostnames
  const enrichedHostnames = mergeHostnameDetails(pendingHostnames, detailMap);

  // t3: Compute root causes
  const diagnosedHostnames = enrichedHostnames.map(computeRootCause);

  // t4: Aggregate scope assessment
  const scopeAssessment = computeScopeAssessment(diagnosedHostnames);

  // t5: Extract account SSL summary
  const c3Response = c3Result.status === "fulfilled" ? c3Result.value : null;
  const accountSslSummary = extractAccountSslSummary(c3Response);

  // t6: Sort
  const sortedHostnames = sortHostnames(diagnosedHostnames);

  // Step 3: Format output with token budget
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedHostnames.length;
  const shownCount = Math.min(total, maxResults);

  const content = buildContent(sortedHostnames, maxResults, scopeAssessment, accountSslSummary, params.zone_id);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shownCount, 0);

  // Step 4: Build hints
  const hints = buildHints(scopeAssessment, diagnosedHostnames, accountSslSummary);

  return { content: trimmed, hints, pagination };
};
