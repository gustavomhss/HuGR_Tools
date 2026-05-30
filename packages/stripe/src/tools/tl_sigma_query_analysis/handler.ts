import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { SigmaQueryAnalysisInput } from "./schema.js";
import type {
  SigmaQueryAnalysisParams,
  ScheduledQueryRunList,
  ScheduledQueryRunDetail,
  ReportType,
  ReportRun,
  PriorRun,
  TemplateRun,
  FieldCoverageItem,
  RunStatus,
} from "./types.js";
import { isFeatureNotActivatedError, featureNotActivatedResult } from "../../adapter/stripe-errors.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/stripe-output.js";
import { noDataError, validateRequiredString} from "../../adapter/stripe-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchScheduledQueryRuns(
  ctx: ToolContext<StripeClient>,
  params: { limit: number },
): Promise<ScheduledQueryRunList> {
  return ctx.provider.get<ScheduledQueryRunList>("/v1/sigma/scheduled_query_runs", {
    limit: String(params.limit ?? 100),
  });
}

async function fetchScheduledQueryRun(
  ctx: ToolContext<StripeClient>,
  runId: string,
): Promise<ScheduledQueryRunDetail | null> {
  try {
    return await ctx.provider.get<ScheduledQueryRunDetail>(
      `/v1/sigma/scheduled_query_runs/${runId}`,
      {},
    );
  } catch {
    return null;
  }
}

async function fetchReportType(
  ctx: ToolContext<StripeClient>,
  params: { report_type_id: string },
): Promise<ReportType> {
  return ctx.provider.get<ReportType>(
    `/v1/reporting/report_types/${params.report_type_id}`,
    {},
  );
}

async function fetchReportRun(
  ctx: ToolContext<StripeClient>,
  runId: string,
): Promise<ReportRun | null> {
  try {
    return await ctx.provider.get<ReportRun>(`/v1/reporting/report_runs/${runId}`, {});
  } catch {
    return null;
  }
}

// ─── Transform helpers ───────────────────────────────────────────

function extractPriorRuns(data: ScheduledQueryRunDetail[]): PriorRun[] {
  return data.map((item) => ({
    id: item.id,
    title: item.title ?? "(untitled)",
    sql_preview: item.sql.length > 120 ? item.sql.slice(0, 120) + "..." : item.sql,
    status: item.status,
    created_ts: item.created,
    result_available_until: item.result_available_until ?? null,
  }));
}

function extractTemplateRun(run: ScheduledQueryRunDetail): TemplateRun {
  return {
    id: run.id,
    title: run.title ?? "(untitled)",
    sql: run.sql,
    status: run.status,
    created_ts: run.created,
    data_load_time: run.data_load_time,
    result_available_until: run.result_available_until ?? null,
    file_url: run.file?.url ?? null,
    error: run.error ?? null,
  };
}

function extractRunStatus(run: ReportRun): RunStatus {
  return {
    id: run.id,
    status: run.status,
    succeeded_at: run.succeeded_at ?? null,
    error: run.error ?? null,
    report_type: run.report_type,
    interval_start: run.parameters?.interval_start ?? null,
    interval_end: run.parameters?.interval_end ?? null,
    download_url: run.result?.url ?? null,
  };
}

function buildFieldCoverage(
  columns: Array<{ column_name: string }>,
  template: TemplateRun | null,
): FieldCoverageItem[] {
  if (!template) return [];
  const sqlLower = template.sql.toLowerCase();
  return columns
    .map((col) => ({
      column_name: col.column_name,
      used_in_template: sqlLower.includes(col.column_name.toLowerCase()),
    }))
    .sort((a, b) => {
      if (a.used_in_template !== b.used_in_template) return a.used_in_template ? -1 : 1;
      return a.column_name.localeCompare(b.column_name);
    });
}

function formatUnixDate(ts: number): string {
  return new Date(ts * 1000).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

// ─── Section formatters ──────────────────────────────────────────

function formatPriorRunsSection(runs: PriorRun[]): string {
  if (runs.length === 0) return "## Prior Scheduled Query Runs\n(no prior runs found)";
  const headers = ["Run ID", "Title", "Status", "Created (UTC)", "SQL Preview"];
  const rows: Record<string, string>[] = runs.map((r) => ({
    "Run ID": r.id,
    "Title": r.title,
    "Status": r.status,
    "Created (UTC)": formatUnixDate(r.created_ts),
    "SQL Preview": r.sql_preview,
  }));
  return `## Prior Scheduled Query Runs\n${formatCSV(headers, rows)}`;
}

function formatTemplateSection(template: TemplateRun): string {
  const lines = [
    `ID: ${template.id}`,
    `Title: ${template.title}`,
    `Status: ${template.status}`,
    `Created: ${formatUnixDate(template.created_ts)}`,
    `Data Load Time: ${formatUnixDate(template.data_load_time)}`,
    `Result Available Until: ${template.result_available_until ? formatUnixDate(template.result_available_until) : "N/A"}`,
    `Download URL: ${template.file_url ?? "N/A"}`,
    `Error: ${template.error ?? "none"}`,
    `SQL:\n${template.sql}`,
  ];
  return `## Template Query Details\n${lines.join("\n")}`;
}

function formatSchemaColumnsSection(columns: Array<{ column_name: string }>): string {
  const headers = ["Column Name"];
  const rows: Record<string, string>[] = columns.map((c) => ({ "Column Name": c.column_name }));
  return `## Available Schema Columns\n${formatCSV(headers, rows)}`;
}

function formatFieldCoverageSection(coverage: FieldCoverageItem[]): string {
  const headers = ["Column Name", "Used in Template"];
  const rows: Record<string, string>[] = coverage.map((c) => ({
    "Column Name": c.column_name,
    "Used in Template": c.used_in_template ? "yes" : "no",
  }));
  return `## Template Field Coverage\n${formatCSV(headers, rows)}`;
}

function formatRunStatusSection(status: RunStatus): string {
  const lines = [
    `ID: ${status.id}`,
    `Status: ${status.status}`,
    `Report Type: ${status.report_type}`,
    `Succeeded At: ${status.succeeded_at ? formatUnixDate(status.succeeded_at) : "N/A"}`,
    `Interval Start: ${status.interval_start ? formatUnixDate(status.interval_start) : "N/A"}`,
    `Interval End: ${status.interval_end ? formatUnixDate(status.interval_end) : "N/A"}`,
    `Download URL: ${status.download_url ?? "N/A"}`,
    `Error: ${status.error ?? "none"}`,
  ];
  return `## Report Run Status\n${lines.join("\n")}`;
}

// ─── Handler ─────────────────────────────────────────────────────

export const sigmaQueryAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<StripeClient>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown>;
  validateRequiredString(p, "report_type_id");
  const params = rawParams as unknown as SigmaQueryAnalysisParams;

  // Phase 1: CRITICAL parallel calls (c1 + c3)
  const [c1Result, c3Result] = await Promise.allSettled([
    fetchScheduledQueryRuns(ctx, { limit: params.limit ?? 10 }),
    fetchReportType(ctx, params),
  ]);

  if (c1Result.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(c1Result.reason);
    if (activationMsg) return featureNotActivatedResult("Sigma Query Analysis", activationMsg);
    throw c1Result.reason as Error;
  }
  if (c3Result.status === "rejected") {
    const activationMsg = isFeatureNotActivatedError(c3Result.reason);
    if (activationMsg) return featureNotActivatedResult("Sigma Query Analysis", activationMsg);
    throw c3Result.reason as Error;
  }

  const c1Response = c1Result.value;
  const c3Response = c3Result.value;

  // t1 + t3: Extract
  const priorRuns = extractPriorRuns(c1Response.data);
  const schemaColumns = c3Response.default_columns.map((col) => ({ column_name: col }));

  if (schemaColumns.length === 0) {
    throw noDataError("Schema Column", params.report_type_id);
  }

  // Phase 2: ENRICHMENT + OPTIONAL parallel calls (c2 + c4)
  const runId = params.scheduled_query_run_id ?? c1Response.data[0]?.id ?? null;
  const [c2Result, c4Result] = await Promise.allSettled([
    runId !== null ? fetchScheduledQueryRun(ctx, runId) : Promise.resolve(null),
    params.report_run_id !== undefined
      ? fetchReportRun(ctx, params.report_run_id)
      : Promise.resolve(null),
  ]);

  const c2Data = c2Result.status === "fulfilled" ? c2Result.value : null;
  const c4Data = c4Result.status === "fulfilled" ? c4Result.value : null;

  // t2, t4, t5: Transform
  const templateRun = c2Data ? extractTemplateRun(c2Data) : null;
  const fieldCoverage = buildFieldCoverage(schemaColumns, templateRun);
  const runStatus = c4Data ? extractRunStatus(c4Data) : null;

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = priorRuns.length;
  const shownRuns = priorRuns.slice(0, maxResults);
  const shownColumns = schemaColumns.slice(0, maxResults);
  const shownCoverage = fieldCoverage.slice(0, maxResults);

  const contextLine = `Sigma analysis for report type '${params.report_type_id}' — ${total} prior query run(s) found`;
  const sections: string[] = [contextLine];

  sections.push(formatPriorRunsSection(shownRuns));
  if (templateRun) sections.push(formatTemplateSection(templateRun));
  sections.push(formatSchemaColumnsSection(shownColumns));
  if (shownCoverage.length > 0) sections.push(formatFieldCoverageSection(shownCoverage));
  if (runStatus) sections.push(formatRunStatusSection(runStatus));

  const content = sections.join("\n\n");
  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shownRuns.length,
    0,
  );

  // Hints
  const hints: string[] = [
    "Sigma scheduled query runs are immutable after creation — copy the SQL locally before the run expires (result_available_until field).",
    "Report type column names map directly to Sigma SQL SELECT clause identifiers. Use dot notation for nested fields (e.g., 'charge.amount').",
    "Run status values: 'completed' = SQL execution finished and results are available, 'errored' = check the error field for failure details.",
  ];

  if (templateRun?.status === "errored") {
    hints.push(
      `Template run ${templateRun.id} has an error: ${templateRun.error}. Review this before using it as a base template.`,
    );
  }
  if (runStatus?.status === "succeeded") {
    hints.push(
      `Report run ${runStatus.id} has completed — download results from: ${runStatus.download_url}`,
    );
  }
  if (runStatus?.status === "running") {
    hints.push(
      `Report run ${runStatus.id} is still processing. Re-run this tool in a few minutes to check completion.`,
    );
  }
  if (runStatus?.status === "failed") {
    hints.push(
      `Report run ${runStatus.id} failed: ${runStatus.error}. Check parameter interval_start/interval_end and retry.`,
    );
  }
  if (total === 0) {
    hints.push(
      "No prior Sigma scheduled query runs found. This may be the first query run in this account or all prior runs have expired.",
    );
  }
  if (fieldCoverage.filter((f) => f.used_in_template).length === 0 && templateRun !== null) {
    hints.push(
      `No schema columns from report type '${params.report_type_id}' were detected in the template SQL. Verify the report type matches the query's target tables.`,
    );
  }

  return { content: trimmed, hints, pagination };
};

void SigmaQueryAnalysisInput;
