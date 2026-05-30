import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { RedirectCollectionAuditInput } from "./schema.js";
import type { RedirectCollectionAuditParams } from "./types.js";
import type {
  BulkRedirectItem,
  BulkRedirectListResponse,
  BulkRedirectCountResponse,
  EnrichedRedirect,
  AuditSummary,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchBulkRedirectCount(
  ctx: ToolContext<VercelClient>,
  params: RedirectCollectionAuditParams,
): Promise<BulkRedirectCountResponse> {
  // No /v1/bulk-redirects/count endpoint exists — derive count from list pagination
  // Fetch a minimal list request to get pagination.total
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  if (params.project_id) queryParams["projectId"] = params.project_id;
  queryParams["per_page"] = "1";
  try {
    const response = await ctx.provider.get<{ pagination?: { total?: number; count?: number } }>(
      "/v1/bulk-redirects",
      queryParams,
    );
    const total = response.pagination?.total ?? response.pagination?.count ?? 0;
    return { count: total };
  } catch {
    return { count: 0 };
  }
}

async function fetchBulkRedirects(
  ctx: ToolContext<VercelClient>,
  params: RedirectCollectionAuditParams,
): Promise<BulkRedirectListResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  if (params.project_id) queryParams["projectId"] = params.project_id;
  queryParams["per_page"] = String(params.limit ?? 100);
  return ctx.provider.get<BulkRedirectListResponse>("/v1/bulk-redirects", queryParams);
}

async function fetchBulkRedirectsPage2(
  ctx: ToolContext<VercelClient>,
  params: RedirectCollectionAuditParams,
  page: string,
): Promise<BulkRedirectListResponse> {
  const queryParams: Record<string, string> = {};
  if (params.team_id) queryParams["teamId"] = params.team_id;
  if (params.project_id) queryParams["projectId"] = params.project_id;
  queryParams["per_page"] = String(params.limit ?? 100);
  queryParams["page"] = page;
  return ctx.provider.get<BulkRedirectListResponse>("/v1/bulk-redirects", queryParams);
}

// ─── Derive / Compute helpers ─────────────────────────────────────

function deriveRedirectType(status: number): string {
  if (status === 301) return "permanent";
  if (status === 302) return "found";
  if (status === 307) return "temporary";
  if (status === 308) return "permanent_redirect";
  return "other";
}

function computeSummary(
  countResponse: BulkRedirectCountResponse,
  allRedirects: BulkRedirectItem[],
  enriched: EnrichedRedirect[],
  expectedCount: number | undefined,
): AuditSummary {
  const by_status = enriched.reduce<Record<string, number>>((acc, r) => {
    const key = String(r.status);
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  return {
    total_api_count: countResponse.count,
    listed_count: allRedirects.length,
    open_redirect_count: enriched.filter((r) => r.is_open_redirect).length,
    by_status,
    count_match: countResponse.count === allRedirects.length,
    expected_count_match: expectedCount != null ? expectedCount === countResponse.count : null,
  };
}

function buildContent(
  summary: AuditSummary,
  sorted: EnrichedRedirect[],
  max: number,
): { content: string; shown: EnrichedRedirect[] } {
  const byStatusStr =
    Object.entries(summary.by_status)
      .map(([k, v]) => `${k}: ${v}`)
      .join(", ") || "none";
  const kvLines = [
    `Total (API): ${summary.total_api_count}`,
    `Listed: ${summary.listed_count}`,
    `Open Redirect Risks: ${summary.open_redirect_count}`,
    `Status Breakdown: ${byStatusStr}`,
    `Count Match: ${summary.count_match}`,
    ...(summary.expected_count_match !== null
      ? [`Expected Count Match: ${summary.expected_count_match}`]
      : []),
  ];
  const headers = ["from", "to", "status", "redirect_type"];
  const toRow = (r: EnrichedRedirect): Record<string, string> => ({
    "from": r.from,
    "to": r.to,
    "status": String(r.status),
    "redirect_type": r.redirect_type,
  });
  const openRisks = sorted.filter((r) => r.is_open_redirect).slice(0, max);
  const shown = sorted.slice(0, max);
  const riskSection =
    openRisks.length > 0
      ? `## Open Redirect Risks\n${formatCSV(headers, openRisks.map(toRow))}`
      : `## Open Redirect Risks\nNone detected.`;
  const allSection =
    shown.length > 0
      ? `## All Redirects\n${formatCSV(headers, shown.map(toRow))}`
      : `## All Redirects\nNo redirects configured.`;
  const ctxLine = `Auditing ${summary.total_api_count} bulk redirects | ${summary.open_redirect_count} open redirect risk(s) | listed: ${summary.listed_count}`;
  return {
    content: `${ctxLine}\n\n## Audit Summary\n${kvLines.join("\n")}\n\n${riskSection}\n\n${allSection}`,
    shown,
  };
}

function buildHints(
  summary: AuditSummary,
  expectedCount: number | undefined,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "HTTP redirect status codes: 301=Moved Permanently, 302=Found (temporary), 307=Temporary Redirect, 308=Permanent Redirect",
    "Open redirect risk: destinations starting with http:// or https:// may allow redirection to arbitrary external domains — review each flagged entry",
    "Use status_filter parameter to narrow results to a specific redirect type (e.g., status_filter=302 for temporary redirects only)",
    "Use expected_count parameter in reconciliation mode to verify the total count matches a known baseline after migration",
  ];
  if (summary.open_redirect_count > 0)
    hints.push(
      `${summary.open_redirect_count} redirect(s) point to external destinations — each should be reviewed for open redirect vulnerability`,
    );
  if (!summary.count_match)
    hints.push(
      `Listed count (${summary.listed_count}) differs from API total (${summary.total_api_count}) — pagination fetched only ${summary.listed_count} of ${summary.total_api_count} entries; increase limit or run again to retrieve full dataset`,
    );
  if (summary.expected_count_match === false)
    hints.push(
      `Expected count (${expectedCount ?? ""}) does not match API total (${summary.total_api_count}) — possible under/over-deployment of redirects during migration`,
    );
  if (summary.listed_count === 0)
    hints.push(
      "No redirects found — the team has no bulk redirects configured, or the status_filter returned no matches",
    );
  if (degraded.length > 0)
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const redirectCollectionAuditHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as RedirectCollectionAuditParams;

  // Fetch c1 + c2 in parallel (both CRITICAL)
  const [r1, r2] = await Promise.allSettled([
    fetchBulkRedirectCount(ctx, params),
    fetchBulkRedirects(ctx, params),
  ]);
  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Redirect Collection Audit", featureMsg);
    throw r1.reason as Error;
  }
  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Redirect Collection Audit", featureMsg);
    throw r2.reason as Error;
  }
  const countResponse = r1.value;
  const listResponse = r2.value;

  // c3: page 2 conditional (ENRICHMENT — degrade gracefully on failure)
  const degraded: string[] = [];
  let page2: BulkRedirectItem[] = [];
  const limit = params.limit ?? 100;
  if (countResponse.count > limit && listResponse.pagination.next !== null) {
    try {
      const r3 = await fetchBulkRedirectsPage2(ctx, params, listResponse.pagination.next);
      page2 = r3.redirects;
    } catch (_err) {
      degraded.push("BulkRedirect page 2");
    }
  }

  // t1: MERGE
  const allRedirects = [...listResponse.redirects, ...page2];
  // t2: FILTER by status_filter
  const filtered =
    params.status_filter != null
      ? allRedirects.filter((r) => r.status === params.status_filter)
      : allRedirects;
  // t3: ENRICH
  const enriched: EnrichedRedirect[] = filtered.map((r) => ({
    ...r,
    is_open_redirect:
      !r.to.startsWith("/") &&
      (r.to.startsWith("http://") || r.to.startsWith("https://")),
    redirect_type: deriveRedirectType(r.status),
  }));
  // t4: AGGREGATE
  const summary = computeSummary(countResponse, allRedirects, enriched, params.expected_count);
  // t5: SORT (is_open_redirect DESC, status ASC, from ASC)
  const sorted = [...enriched].sort((a, b) => {
    if (a.is_open_redirect !== b.is_open_redirect) return a.is_open_redirect ? -1 : 1;
    if (a.status !== b.status) return a.status - b.status;
    return a.from.localeCompare(b.from);
  });

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const max = getMaxResults("concise");
  const { content: raw, shown } = buildContent(summary, sorted, max);
  const { content: trimmed, pagination } = enforceTokenBudget(
    raw,
    budget,
    sorted.length,
    shown.length,
    0,
  );
  const hints = buildHints(summary, params.expected_count, degraded);

  return { content: trimmed, hints, pagination };
};

void RedirectCollectionAuditInput;
