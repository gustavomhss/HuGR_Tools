import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { CrawlFailureDiagnosisInput } from "./schema.js";
import type {
  CrawlFailureDiagnosisParams,
  CrawlJobConfig,
  CrawlJobResult,
  CrawlJobError,
  ErrorSummaryEntry,
  ConfigDiffEntry,
  RootCauseAnalysis,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCrawlJob(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  jobId: string,
): Promise<CloudflareResponse<CrawlJobResult>> {
  return ctx.provider.get<CrawlJobResult>(
    `/accounts/${accountId}/browser-rendering/crawl/${jobId}`,
  );
}

// ─── Compute helpers ─────────────────────────────────────────────

function extractUrlHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function computeConfigDiff(
  failedConfig: CrawlJobConfig,
  successfulConfig: CrawlJobConfig,
): ConfigDiffEntry[] {
  const diffs: ConfigDiffEntry[] = [];
  const fields = ["max_depth", "allow_external", "crawl_budget", "timeout", "render_wait"] as const;

  for (const field of fields) {
    if (failedConfig[field] !== successfulConfig[field]) {
      diffs.push({
        parameter: field,
        failedValue: String(failedConfig[field]),
        successfulValue: String(successfulConfig[field]),
      });
    }
  }

  const failedHost = extractUrlHost(failedConfig.start_url);
  const successHost = extractUrlHost(successfulConfig.start_url);
  if (failedHost !== successHost) {
    diffs.push({ parameter: "start_url_host", failedValue: failedHost, successfulValue: successHost });
  }

  return diffs;
}

function computeErrorSummary(errors: CrawlJobError[]): ErrorSummaryEntry[] {
  const map = new Map<string, ErrorSummaryEntry>();

  for (const err of errors) {
    const existing = map.get(err.error);
    if (existing) {
      existing.count++;
      existing.affectedUrls.push(err.url);
      existing.statusCodes.push(err.status_code);
    } else {
      map.set(err.error, {
        errorMessage: err.error,
        count: 1,
        affectedUrls: [err.url],
        statusCodes: [err.status_code],
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 5);
}

function computeRootCause(
  errorSummary: ErrorSummaryEntry[],
  configDiff: ConfigDiffEntry[],
  successfulJob: CrawlJobResult | null,
): RootCauseAnalysis {
  const topCodes = errorSummary[0]?.statusCodes ?? [];
  const hasBotProtection = topCodes.includes(403) || topCodes.includes(429);

  if (hasBotProtection) {
    const code = topCodes.includes(403) ? 403 : 429;
    return {
      category: "BOT_PROTECTION",
      explanation: `Target site is blocking crawler requests with HTTP ${code}`,
      recommendation: "Add rate limiting delays and rotate user-agent headers in crawl config",
    };
  }

  const timeoutDiff = configDiff.find((d) => d.parameter === "timeout");
  const hasTimeoutError = errorSummary.some((e) => e.errorMessage.toLowerCase().includes("timeout"));

  if (timeoutDiff && hasTimeoutError) {
    return {
      category: "RENDERING_TIMEOUT",
      explanation: `Rendering timeout mismatch: failed=${timeoutDiff.failedValue}ms, successful=${timeoutDiff.successfulValue}ms`,
      recommendation: `Increase timeout to match successful job value: ${timeoutDiff.successfulValue}ms`,
    };
  }

  if (configDiff.length > 0) {
    const diffParams = configDiff.map((d) => d.parameter).join(", ");
    return {
      category: "CONFIG_DIVERGENCE",
      explanation: `Configuration differs in ${diffParams}`,
      recommendation: `Align failed job config to match successful job for differing parameters: ${diffParams}`,
    };
  }

  return {
    category: "UNKNOWN",
    explanation: "No configuration difference detected; possible transient platform error or undocumented target site change",
    recommendation: "Check target site availability and review platform status; retry with identical configuration to successful job",
  };
}

// ─── Section builders ────────────────────────────────────────────

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

function buildJobOverviewSection(job: CrawlJobResult): string {
  return buildKvSection("Crawl Job Overview", {
    "Job ID": job.id,
    "Status": job.status,
    "Start URL": job.config.start_url,
    "Total Pages": String(job.metadata.total_pages),
    "Failed Pages": String(job.metadata.failed_pages),
    "Created At": job.metadata.created_at,
    "Completed At": job.metadata.completed_at,
  });
}

function buildErrorPatternsSection(entries: ErrorSummaryEntry[]): string {
  if (entries.length === 0) return "### Top Error Patterns (Failed Job)\nNo errors recorded.";

  const headers = ["Error Message", "Count", "Affected URLs", "Status Codes"];
  const rows: Record<string, string>[] = entries.map((e) => ({
    "Error Message": e.errorMessage,
    "Count": String(e.count),
    "Affected URLs": e.affectedUrls.slice(0, 3).join("; "),
    "Status Codes": [...new Set(e.statusCodes)].join(", "),
  }));

  return `### Top Error Patterns (Failed Job)\n${formatCSV(headers, rows)}`;
}

function buildConfigComparisonSection(diffs: ConfigDiffEntry[]): string {
  if (diffs.length === 0) return "### Configuration Comparison\nNo configuration differences detected.";

  const headers = ["Parameter", "Failed Job", "Successful Job"];
  const rows: Record<string, string>[] = diffs.map((d) => ({
    "Parameter": d.parameter,
    "Failed Job": d.failedValue,
    "Successful Job": d.successfulValue,
  }));

  return `### Configuration Comparison\n${formatCSV(headers, rows)}`;
}

function buildRootCauseSection(rca: RootCauseAnalysis): string {
  return buildKvSection("Root Cause Analysis", {
    "Category": rca.category,
    "Explanation": rca.explanation,
    "Recommendation": rca.recommendation,
  });
}

// ─── Handler ─────────────────────────────────────────────────────

export const crawlFailureDiagnosisHandler = async (
  rawParams: CrawlFailureDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CrawlFailureDiagnosisParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2] = await Promise.allSettled([
    fetchCrawlJob(ctx, params.account_id, params.failed_job_id),
    fetchCrawlJob(ctx, params.account_id, params.successful_job_id),
  ]);

  if (r1.status === "rejected") throw noDataError("CrawlJob", "failed job fetch");
  const failedJob = r1.value.result;
  if (!failedJob) throw noDataError("CrawlJob", "failed job result is empty");

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("SuccessfulCrawlJob");
  const successfulJob = r2.status === "fulfilled" ? r2.value.result : null;

  // ── Step 2: Transform ───────────────────────────────────────
  const errorSummary = computeErrorSummary(failedJob.errors ?? []);
  const configDiff = successfulJob ? computeConfigDiff(failedJob.config, successfulJob.config) : [];
  const rootCauseAnalysis = computeRootCause(errorSummary, configDiff, successfulJob);

  // ── Step 3: Format output ───────────────────────────────────
  const overviewSection = buildJobOverviewSection(failedJob);
  const errorSection = buildErrorPatternsSection(errorSummary);
  const configSection = buildConfigComparisonSection(configDiff);
  const rcaSection = buildRootCauseSection(rootCauseAnalysis);

  const contextLine = `Diagnosing crawl job ${params.failed_job_id} against baseline ${params.successful_job_id} — ${failedJob.metadata.failed_pages} of ${failedJob.metadata.total_pages} pages failed`;

  const content = [
    contextLine, "", overviewSection, "", errorSection, "", configSection, "", rcaSection,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const totalItems = errorSummary.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalItems, totalItems, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints: string[] = [
    "Crawl job statuses: running, complete, failed, cancelled",
    "Common crawl failure causes: bot protection (HTTP 403/429), rendering timeout, invalid SSL certificate, redirect loop",
    "BrowserRendering has no LIST endpoint — job IDs must be supplied from an external monitoring or alerting system",
    "Worker script error logs and execution traces are not available through the Browser Rendering API",
  ];

  if (rootCauseAnalysis.category === "BOT_PROTECTION") {
    hints.push("Bot protection detected — target site is actively blocking the crawler. Consider adding crawl delays, rotating user-agents, or contacting the site owner for crawl permission.");
  }
  if (rootCauseAnalysis.category === "RENDERING_TIMEOUT" && successfulJob) {
    hints.push(`Rendering timeout is the likely cause. The failed job timeout (${failedJob.config.timeout}ms) is lower than the successful job (${successfulJob.config.timeout}ms).`);
  }
  if (successfulJob === null) {
    hints.push("Successful job data unavailable — comparison skipped. Showing failed job error details only. Provide a valid successful_job_id for full root cause analysis.");
  }
  const topError = errorSummary[0];
  if (topError && topError.count > 10) {
    hints.push(`${topError.count} pages failed with the same error '${topError.errorMessage}' — this is a systematic failure pattern, not a one-off error.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — schema is consumed by the tool registration layer
void CrawlFailureDiagnosisInput;
