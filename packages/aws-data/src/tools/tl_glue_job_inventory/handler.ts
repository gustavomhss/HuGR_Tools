import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { GlueJobInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import {
  GetJobsCommand,
  GetJobRunsCommand,
  type Job,
} from "@aws-sdk/client-glue";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const glueJobInventoryHandler = async (rawParams: GlueJobInventoryParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const params = rawParams;

  // Paginate GetJobs
  const allJobs: Job[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.glue.send(new GetJobsCommand({ MaxResults: 100, NextToken: nextToken }));
    allJobs.push(...(resp.Jobs ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  let jobs = allJobs;

  if (jobs.length === 0) {
    throw noDataError("Glue jobs", "this account/region");
  }

  if (params.name_filter) {
    const filter = params.name_filter.toLowerCase();
    jobs = jobs.filter(j => (j.Name ?? "").toLowerCase().includes(filter));
    if (jobs.length === 0) {
      throw noDataError("Glue jobs", `name_filter=${params.name_filter}`);
    }
  }

  // Fetch last run for each job (best-effort, parallel)
  const runPromises = jobs.map(j =>
    ctx.provider.glue.send(new GetJobRunsCommand({ JobName: j.Name!, MaxResults: 1 }))
      .then(r => r.JobRuns?.[0] ?? null)
      .catch(() => null),
  );
  const lastRuns = await Promise.all(runPromises);

  // Type distribution
  const typeCounts: Record<string, number> = {};
  const versionCounts: Record<string, number> = {};
  for (const j of jobs) {
    const type = j.Command?.Name ?? "unknown";
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;
    const ver = j.GlueVersion ?? "unknown";
    versionCounts[ver] = (versionCounts[ver] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Glue Jobs (${jobs.length})`);
  sections.push("");

  sections.push("Job Type Distribution:");
  for (const [type, count] of Object.entries(typeCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${type}: ${count}`);
  }
  sections.push("");

  sections.push("Glue Version Distribution:");
  for (const [ver, count] of Object.entries(versionCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${ver}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = jobs.slice(0, maxResults);

  const headers = ["Name", "Type", "GlueVer", "WorkerType", "Workers", "Timeout", "LastRunState", "LastRunDur"];
  const rows = shown.map((j, i) => {
    const run = lastRuns[i];
    const durationSec = run?.ExecutionTime ?? 0;
    const durStr = durationSec > 0 ? `${Math.round(durationSec / 60)}m` : "N/A";

    return {
      Name: sanitizeForOutput(j.Name ?? ""),
      Type: sanitizeForOutput(j.Command?.Name ?? "unknown"),
      GlueVer: sanitizeForOutput(j.GlueVersion ?? "N/A"),
      WorkerType: sanitizeForOutput(j.WorkerType ?? "N/A"),
      Workers: String(j.NumberOfWorkers ?? 0),
      Timeout: `${j.Timeout ?? 0}m`,
      LastRunState: sanitizeForOutput(run?.JobRunState ?? "NEVER_RUN"),
      LastRunDur: durStr,
    };
  });

  sections.push(formatCSV(headers, rows));

  // Failure summary
  const failedRuns = lastRuns.filter(r => r?.JobRunState === "FAILED");
  if (failedRuns.length > 0) {
    sections.push("");
    sections.push(`WARNING: ${failedRuns.length} job(s) have FAILED last run`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, jobs.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_glue_etl_failure_triage to investigate failed job runs",
    "Use tl_glue_crawler_status to check crawler health",
    "Use tl_glue_catalog_audit to review the Data Catalog",
    ...(failedRuns.length > 0 ? [`${failedRuns.length} job(s) failed — use tl_glue_etl_failure_triage for root cause`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${allJobs.length} jobs processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
