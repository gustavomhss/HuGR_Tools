import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { ExtractionMethodEvaluationInput } from "./schema.js";
void ExtractionMethodEvaluationInput;
import type {
  ExtractionMethodEvaluationParams,
  BrowserRenderingTextResponse,
  BrowserRenderingJsonResponse,
  UsageResponse,
  MethodComparisonRow,
  CapacityAssessment,
  Recommendation,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchContent(
  ctx: ToolContext<CloudflareClient>,
  params: ExtractionMethodEvaluationParams,
): Promise<BrowserRenderingTextResponse> {
  const body: Record<string, unknown> = { url: params.sample_url };
  if (params.wait_for_selector) body.waitForSelector = params.wait_for_selector;
  body.cacheTTL = String(params.cache_ttl ?? 0);
  const resp = await ctx.provider.post<BrowserRenderingTextResponse>(
    `/accounts/${params.account_id}/browser-rendering/content`,
    body,
  );
  return resp.result;
}

async function fetchMarkdown(
  ctx: ToolContext<CloudflareClient>,
  params: ExtractionMethodEvaluationParams,
): Promise<BrowserRenderingTextResponse> {
  const body: Record<string, unknown> = { url: params.sample_url };
  if (params.wait_for_selector) body.waitForSelector = params.wait_for_selector;
  body.cacheTTL = String(params.cache_ttl ?? 0);
  const resp = await ctx.provider.post<BrowserRenderingTextResponse>(
    `/accounts/${params.account_id}/browser-rendering/markdown`,
    body,
  );
  return resp.result;
}

async function fetchJson(
  ctx: ToolContext<CloudflareClient>,
  params: ExtractionMethodEvaluationParams,
): Promise<BrowserRenderingJsonResponse> {
  const body: Record<string, unknown> = { url: params.sample_url };
  if (params.wait_for_selector) body.waitForSelector = params.wait_for_selector;
  if (params.json_prompt) body.prompt = params.json_prompt;
  body.cacheTTL = String(params.cache_ttl ?? 0);
  const resp = await ctx.provider.post<BrowserRenderingJsonResponse>(
    `/accounts/${params.account_id}/browser-rendering/json`,
    body,
  );
  return resp.result;
}

async function fetchUsage(
  ctx: ToolContext<CloudflareClient>,
  params: ExtractionMethodEvaluationParams,
): Promise<UsageResponse> {
  const resp = await ctx.provider.get<UsageResponse>(
    `/accounts/${params.account_id}/billing/usage/paygo`,
  );
  return resp.result;
}

// ─── Compute helpers ─────────────────────────────────────────────

function qualityRank(score: string): number {
  return score === "HIGH" ? 3 : score === "MEDIUM" ? 2 : 1;
}

function computeCapacity(
  usageResult: UsageResponse | null,
  estimatedMonthlyRequests: number,
): CapacityAssessment {
  if (!usageResult || usageResult.success !== true) {
    return {
      status: "UNKNOWN",
      reason: "Billing API unavailable or not a PayGo account",
      current_usage: null,
      usage_limit: null,
      available_headroom: null,
      estimated_monthly_requests: estimatedMonthlyRequests,
      headroom_after_addition: null,
      has_capacity: null,
    };
  }
  const entry = usageResult.result?.find(
    (e) => e.product.toLowerCase() === "browser-rendering",
  );
  if (!entry) {
    return {
      status: "UNKNOWN",
      reason: "Billing API unavailable or not a PayGo account",
      current_usage: null,
      usage_limit: null,
      available_headroom: null,
      estimated_monthly_requests: estimatedMonthlyRequests,
      headroom_after_addition: null,
      has_capacity: null,
    };
  }
  const available_headroom = entry.limit - entry.used;
  const headroom_after_addition = available_headroom - estimatedMonthlyRequests;
  const has_capacity = available_headroom >= estimatedMonthlyRequests;
  return {
    status: has_capacity ? "SUFFICIENT" : "INSUFFICIENT",
    current_usage: entry.used,
    usage_limit: entry.limit,
    available_headroom,
    estimated_monthly_requests: estimatedMonthlyRequests,
    headroom_after_addition,
    has_capacity,
  };
}

function buildRecommendation(
  comparisonTable: MethodComparisonRow[],
  capacity: CapacityAssessment,
  params: ExtractionMethodEvaluationParams,
): Recommendation {
  const top = comparisonTable[0]!;
  const endpoint = `/accounts/${params.account_id}/browser-rendering/${top.method}`;
  const sizeMetric = top.field_count !== undefined
    ? `${top.field_count} fields`
    : `${top.size_chars} chars`;
  let rationale = `Method ${top.method} scored ${top.quality_score} with ${sizeMetric} output`;
  if (capacity.has_capacity === false) {
    rationale += ". NOTE: Capacity insufficient — upgrade account before deploying.";
  }
  return {
    recommended_method: top.method,
    quality_score: top.quality_score,
    rationale,
    pipeline_config: {
      extraction_method: top.method,
      endpoint,
      cacheTTL: params.cache_ttl ?? 0,
      ...(params.wait_for_selector ? { waitForSelector: params.wait_for_selector } : {}),
    },
    capacity_warning: capacity.has_capacity === false,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const extractionMethodEvaluationHandler = async (
  params: ExtractionMethodEvaluationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch all in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchContent(ctx, params),
    fetchMarkdown(ctx, params),
    fetchJson(ctx, params),
    fetchUsage(ctx, params),
  ]);

  const contentResp = r1.status === "fulfilled" ? r1.value : null;
  const markdownResp = r2.status === "fulfilled" ? r2.value : null;
  const jsonResp = r3.status === "fulfilled" ? r3.value : null;
  const usageResp = r4.status === "fulfilled" ? r4.value : null;

  // Step 2: Extract (t1, t2, t3)
  const html_content = contentResp?.success && contentResp.result ? contentResp.result : "";
  const markdown_content = markdownResp?.success && markdownResp.result ? markdownResp.result : "";
  const json_content =
    jsonResp?.success && jsonResp.result !== null && typeof jsonResp.result === "object"
      ? jsonResp.result
      : null;

  // Check CRITICAL data — both c1 and c2 failed means no usable extraction
  if (!contentResp?.success && !markdownResp?.success) {
    throw noDataError("BrowserRendering", "extraction method evaluation");
  }

  // Step 3: Compute quality metrics (t4)
  const html_char_count = html_content.length;
  const html_quality_score =
    html_char_count > 5000 ? "HIGH" : html_char_count > 500 ? "MEDIUM" : "LOW";
  const html_preview = html_content.slice(0, 300);

  const markdown_char_count = markdown_content.length;
  const markdown_heading_count = (markdown_content.match(/^#{1,6}\s/gm) ?? []).length;
  const markdown_quality_score =
    markdown_heading_count >= 3 && markdown_char_count > 1000
      ? "HIGH"
      : markdown_char_count > 200
      ? "MEDIUM"
      : "LOW";
  const markdown_preview = markdown_content.slice(0, 300);

  const json_field_count = json_content !== null ? Object.keys(json_content).length : 0;
  const json_quality_score =
    json_field_count > 5 ? "HIGH" : json_field_count > 0 ? "MEDIUM" : "LOW";
  const json_preview =
    json_content !== null ? JSON.stringify(json_content).slice(0, 300) : "N/A";
  const json_available = json_content !== null;

  // Step 4: Build comparison table (t5)
  const rawTable: MethodComparisonRow[] = [
    {
      method: "content",
      endpoint: "/browser-rendering/content",
      output_preview: html_preview,
      size_chars: html_char_count,
      quality_score: html_quality_score,
      status: contentResp?.success ? "OK" : "UNAVAILABLE",
    },
    {
      method: "markdown",
      endpoint: "/browser-rendering/markdown",
      output_preview: markdown_preview,
      size_chars: markdown_char_count,
      heading_count: markdown_heading_count,
      quality_score: markdown_quality_score,
      status: markdownResp?.success ? "OK" : "UNAVAILABLE",
    },
    {
      method: "json",
      endpoint: "/browser-rendering/json",
      output_preview: json_preview,
      size_chars: json_available ? JSON.stringify(json_content).length : 0,
      field_count: json_field_count,
      quality_score: json_quality_score,
      status: json_available ? "OK" : "UNAVAILABLE",
    },
  ];

  const comparisonTable = rawTable
    .filter((r) => r.status === "OK")
    .sort((a, b) => qualityRank(b.quality_score) - qualityRank(a.quality_score));

  if (comparisonTable.length === 0) {
    throw noDataError("BrowserRendering", "extraction method evaluation");
  }

  // Step 5: Capacity assessment (t6, t7)
  const capacity = computeCapacity(usageResp, params.estimated_monthly_requests);

  // Step 6: Recommendation (t8)
  const recommendation = buildRecommendation(comparisonTable, capacity, params);

  // Step 7: Format output
  const maxResults = getMaxResults("concise");
  const total = comparisonTable.length;
  const shown = comparisonTable.slice(0, maxResults);

  const tableHeaders = ["Method", "Quality Score", "Output Size (chars)", "Output Preview", "Status"];
  const tableRows: Record<string, string>[] = shown.map((r) => ({
    "Method": r.method,
    "Quality Score": r.quality_score,
    "Output Size (chars)": String(r.size_chars),
    "Output Preview": r.output_preview.replace(/\n/g, " ").slice(0, 100),
    "Status": r.status,
  }));
  const csv = formatCSV(tableHeaders, tableRows);

  const capacityLines = [
    `Status: ${capacity.status}`,
    capacity.reason ? `Reason: ${capacity.reason}` : null,
    capacity.current_usage !== null ? `Current Usage: ${capacity.current_usage}` : null,
    capacity.usage_limit !== null ? `Usage Limit: ${capacity.usage_limit}` : null,
    capacity.available_headroom !== null ? `Available Headroom: ${capacity.available_headroom}` : null,
    `Estimated Monthly Requests: ${params.estimated_monthly_requests}`,
    capacity.headroom_after_addition !== null
      ? `Headroom After Addition: ${capacity.headroom_after_addition}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const pipelineCfg = recommendation.pipeline_config;
  const recommendationLines = [
    `Recommended Method: ${recommendation.recommended_method}`,
    `Quality Score: ${recommendation.quality_score}`,
    `Rationale: ${recommendation.rationale}`,
    `Pipeline Config:`,
    `  extraction_method: ${pipelineCfg.extraction_method}`,
    `  endpoint: ${pipelineCfg.endpoint}`,
    `  cacheTTL: ${pipelineCfg.cacheTTL}`,
    pipelineCfg.waitForSelector ? `  waitForSelector: ${pipelineCfg.waitForSelector}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const contextLine = `Extraction method evaluation for ${params.sample_url} — ${total} methods tested, recommended: ${recommendation.recommended_method}`;
  const content = [
    contextLine,
    "",
    "## Extraction Method Comparison",
    csv,
    "",
    "## Account Capacity Assessment",
    capacityLines,
    "",
    "## Recommended Method & Pipeline Configuration",
    recommendationLines,
  ].join("\n");

  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // Step 8: Hints
  const hints: string[] = [
    "JSON extraction requires a prompt or schema in the request body to return structured data — without it the result may be empty or generic",
    "Set cache_ttl=0 to force a fresh browser load for each method; default is 5s which may return a cached response",
    "Browser Rendering POST requests count against your account's billable usage even when used for evaluation",
  ];

  if (json_content === null) {
    hints.push(
      "JSON extraction returned no structured data — provide a json_prompt describing the fields to extract (e.g. 'Extract product title, price, and description')",
    );
  }
  if (capacity.has_capacity === false) {
    const over = Math.abs(capacity.headroom_after_addition ?? 0);
    hints.push(
      `Estimated crawl volume of ${params.estimated_monthly_requests} requests/month exceeds available capacity by ${over} requests — upgrade your Browser Rendering plan before onboarding this source`,
    );
  }
  if (html_char_count === 0 && markdown_char_count === 0) {
    hints.push(
      "All extraction methods returned empty content — the page may require authentication, have bot-detection active, or block headless browsers; consider using waitForSelector or adding cookies",
    );
  }
  if (capacity.status === "UNKNOWN") {
    hints.push(
      "Account capacity could not be assessed — billing API returned an error or this account is not on a PayGo plan; verify capacity manually before deploying the new content source",
    );
  }

  return { content: trimmed, hints, pagination };
};
