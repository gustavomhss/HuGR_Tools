import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { RedirectDeploymentVerifyInput } from "./schema.js";
import type { RedirectDeploymentVerifyParams } from "./types.js";
import type {
  BulkRedirectEntry,
  BulkRedirectListResponse,
  BulkRedirectCountResponse,
  DeltaInfo,
  StatusDistributionRow,
  RedirectSampleEntry,
} from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/vercel-output.js";
import { validateRequiredString, isVercelFeatureError, featureNotAvailableResult } from "../../adapter/vercel-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRedirectCount(
  ctx: ToolContext<VercelClient>,
  params: RedirectDeploymentVerifyParams,
): Promise<BulkRedirectCountResponse> {
  // No /v1/bulk-redirects/count endpoint exists — derive count from list pagination
  const q: Record<string, string> = { projectId: params.project_id };
  if (params.team_id) q["teamId"] = params.team_id;
  q["per_page"] = "1";
  try {
    const response = await ctx.provider.get<{ pagination?: { total?: number; count?: number } }>(
      "/v1/bulk-redirects",
      q,
    );
    const total = response.pagination?.total ?? response.pagination?.count ?? 0;
    return { total };
  } catch {
    return { total: 0 };
  }
}

async function fetchRedirectList(
  ctx: ToolContext<VercelClient>,
  params: RedirectDeploymentVerifyParams,
  cursor?: string,
): Promise<BulkRedirectListResponse> {
  const q: Record<string, string> = { projectId: params.project_id };
  if (params.team_id) q["teamId"] = params.team_id;
  if (cursor) q["page"] = cursor;
  q["per_page"] = String(params.limit ?? 100);
  return ctx.provider.get<BulkRedirectListResponse>("/v1/bulk-redirects", q);
}

// ─── Compute / Derive helpers ────────────────────────────────────

function computeDeltaInfo(
  mode: string,
  currentCount: number,
  expectedCount: number | null,
): DeltaInfo {
  if (mode === "verify" && expectedCount !== null) {
    const delta = currentCount - expectedCount;
    return { mode, current_count: currentCount, expected_count: expectedCount, delta, verdict: delta === 0 ? "PASS" : "FAIL" };
  }
  return { mode, current_count: currentCount, expected_count: expectedCount, delta: null, verdict: "BASELINE" };
}

function computeStatusDistribution(redirects: BulkRedirectEntry[]): StatusDistributionRow[] {
  if (redirects.length === 0) return [];
  const groups = new Map<number, number>();
  for (const r of redirects) groups.set(r.status, (groups.get(r.status) ?? 0) + 1);
  return [...groups.entries()]
    .map(([status, count]) => ({ status, count, percentage: Math.round((count / redirects.length) * 100) }))
    .sort((a, b) => b.count - a.count);
}

function deriveRedirectSample(redirects: BulkRedirectEntry[]): RedirectSampleEntry[] {
  return [...redirects]
    .sort((a, b) => a.from.toLowerCase().localeCompare(b.from.toLowerCase()))
    .slice(0, 50)
    .map(({ from, to, status }) => ({ from, to, status }));
}

function buildContent(
  deltaInfo: DeltaInfo,
  statusDist: StatusDistributionRow[],
  sortedRedirects: RedirectSampleEntry[],
  maxResults: number,
): { content: string; shownCount: number; total: number } {
  const kvLines = [
    `Mode: ${deltaInfo.mode}`,
    `Current Count: ${deltaInfo.current_count}`,
    `Expected Count: ${deltaInfo.expected_count !== null ? String(deltaInfo.expected_count) : "N/A"}`,
    `Delta: ${deltaInfo.delta !== null ? String(deltaInfo.delta) : "N/A"}`,
    `Verdict: ${deltaInfo.verdict}`,
  ].join("\n");
  const distHeaders = ["Status Code", "Count", "Percentage"];
  const distRows: Record<string, string>[] = statusDist.map((d) => ({
    "Status Code": String(d.status),
    "Count": String(d.count),
    "Percentage": `${d.percentage}%`,
  }));
  const sampleHeaders = ["From", "To", "Status"];
  const shown = sortedRedirects.slice(0, maxResults);
  const sampleRows: Record<string, string>[] = shown.map((r) => ({
    "From": r.from,
    "To": r.to,
    "Status": String(r.status),
  }));
  const contextLine = `Mode: ${deltaInfo.mode} | Current count: ${deltaInfo.current_count} | Verdict: ${deltaInfo.verdict}`;
  const content = [
    contextLine,
    "",
    "## Verification Summary",
    kvLines,
    "",
    "## Status Distribution",
    formatCSV(distHeaders, distRows),
    "",
    "## Redirect Sample (first 50)",
    formatCSV(sampleHeaders, sampleRows),
  ].join("\n");
  return { content, shownCount: shown.length, total: sortedRedirects.length };
}

// ─── Handler ─────────────────────────────────────────────────────

export const redirectDeploymentVerifyHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<VercelClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as RedirectDeploymentVerifyParams;
  validateRequiredString(params.mode, "mode");

  // Step 1: Fetch c1 and c2 in parallel (no depends_on)
  const [r1, r2] = await Promise.allSettled([
    fetchRedirectCount(ctx, params),
    fetchRedirectList(ctx, params, undefined),
  ]);

  if (r1.status === "rejected") {
    const featureMsg = isVercelFeatureError(r1.reason);
    if (featureMsg) return featureNotAvailableResult("Redirect Deployment Verify", featureMsg);
    throw r1.reason as Error;
  }
  if (r2.status === "rejected") {
    const featureMsg = isVercelFeatureError(r2.reason);
    if (featureMsg) return featureNotAvailableResult("Redirect Deployment Verify", featureMsg);
    throw r2.reason as Error;
  }

  const countResponse = r1.value;
  const page1 = r2.value;

  // Step 1b: Fetch c3 if pagination cursor exists (depends_on c2 — sequential)
  const [r3] = await Promise.allSettled([
    page1.pagination.next
      ? fetchRedirectList(ctx, params, page1.pagination.next)
      : Promise.resolve({ redirects: [], pagination: { count: 0, next: null } }),
  ]);
  const page2 = r3.status === "fulfilled"
    ? r3.value
    : { redirects: [], pagination: { count: 0, next: null } };

  // Step 2: Transform
  const currentCount = countResponse.total ?? 0;
  const allRedirects: BulkRedirectEntry[] = [
    ...(page1.redirects ?? []),
    ...(page2.redirects ?? []),
  ];
  const deltaInfo = computeDeltaInfo(params.mode, currentCount, params.expected_count ?? null);
  const statusDist = computeStatusDistribution(allRedirects);
  const sortedRedirects = deriveRedirectSample(allRedirects);

  // Decode cursor → offset
  let pageOffset = 0;
  if (params.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64").toString("utf-8")) as { offset?: number };
      pageOffset = typeof decoded.offset === "number" ? decoded.offset : 0;
    } catch { pageOffset = 0; }
  }

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const { content, shownCount, total } = buildContent(deltaInfo, statusDist, sortedRedirects.slice(pageOffset), maxResults);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total - pageOffset, shownCount, pageOffset);
  const nextOffset = pageOffset + shownCount;
  const finalPagination = nextOffset < total
    ? { ...pagination, hasMore: true, nextCursor: Buffer.from(JSON.stringify({ offset: nextOffset })).toString("base64") }
    : pagination;

  // Step 4: Hints
  const hints: string[] = [
    "BulkRedirect status codes: 301 = Permanent Redirect, 302 = Temporary Redirect, 307 = Temporary Redirect (method preserved), 308 = Permanent Redirect (method preserved).",
    "Run this tool in baseline mode before any bulk redirect write operation to record the pre-operation count.",
    "After performing the redirect deploy or rollback, rerun with mode=verify and pass the expected total count to confirm the delta is correct.",
  ];
  if (params.mode === "verify" && deltaInfo.verdict === "FAIL") {
    hints.push(`Delta mismatch: current count is ${currentCount} but expected ${params.expected_count} (delta: ${deltaInfo.delta}). Do not proceed — investigate the batch before retrying.`);
  }
  if (params.mode === "verify" && deltaInfo.verdict === "PASS") {
    hints.push(`Redirect count matches expected (${params.expected_count}). Operation verified — safe to proceed.`);
  }
  if (currentCount === 0) {
    hints.push("No bulk redirects found. Verify team_id is correct or confirm that redirects have been deployed.");
  }
  if (params.mode === "baseline") {
    hints.push(`Baseline captured: ${currentCount} redirects. Pass expected_count equal to ${currentCount} plus your intended batch size when rerunning in verify mode after the write operation.`);
  }

  return { content: trimmed, hints, pagination: finalPagination };
};

void RedirectDeploymentVerifyInput;
