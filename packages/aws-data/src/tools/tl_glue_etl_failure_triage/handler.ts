import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import type { GlueEtlFailureTriageParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  GetJobRunsCommand,
  GetJobCommand,
} from "@aws-sdk/client-glue";

export const glueEtlFailureTriageHandler = async (rawParams: GlueEtlFailureTriageParams, ctx: ToolContext<AwsDataProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "job_name");
  const params = rawParams;
  const maxRuns = params.limit ?? 10;

  // Fetch job metadata and runs in parallel
  const [rJob, rRuns] = await Promise.allSettled([
    ctx.provider.glue.send(new GetJobCommand({ JobName: params.job_name })),
    ctx.provider.glue.send(new GetJobRunsCommand({ JobName: params.job_name, MaxResults: Math.min(maxRuns * 3, 100) })),
  ]);

  if (rRuns.status === "rejected") {
    const err = rRuns.reason as Error;
    if (err.name === "EntityNotFoundException") {
      throw noDataError(params.job_name, "Glue jobs");
    }
    throw err;
  }

  const allRuns = rRuns.value.JobRuns ?? [];
  const failedRuns = allRuns.filter(r => r.JobRunState === "FAILED").slice(0, maxRuns);

  const sections: string[] = [];

  // Job metadata
  if (rJob.status === "fulfilled" && rJob.value.Job) {
    const job = rJob.value.Job;
    sections.push(`## Job: ${sanitizeForOutput(job.Name ?? params.job_name)}`);
    sections.push(`Type: ${sanitizeForOutput(job.Command?.Name ?? "unknown")} | Glue: ${sanitizeForOutput(job.GlueVersion ?? "N/A")} | Workers: ${job.NumberOfWorkers ?? 0} x ${sanitizeForOutput(job.WorkerType ?? "N/A")}`);
    sections.push(`Timeout: ${job.Timeout ?? 0}m | MaxRetries: ${job.MaxRetries ?? 0}`);
  } else {
    sections.push(`## Job: ${sanitizeForOutput(params.job_name)}`);
  }

  sections.push("");

  // Run summary
  const totalRuns = allRuns.length;
  const failCount = allRuns.filter(r => r.JobRunState === "FAILED").length;
  const succCount = allRuns.filter(r => r.JobRunState === "SUCCEEDED").length;
  const runningCount = allRuns.filter(r => r.JobRunState === "RUNNING").length;

  sections.push(`Run History (last ${totalRuns}): ${succCount} succeeded, ${failCount} failed, ${runningCount} running`);

  if (failedRuns.length === 0) {
    sections.push("");
    sections.push("No failed runs found in recent history.");

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "All recent runs succeeded — job appears healthy",
        "Use tl_glue_job_inventory for a broader overview of all jobs",
      ],
      pagination,
    };
  }

  sections.push("");
  sections.push(`## Failed Runs (${failedRuns.length})`);
  sections.push("");

  // Error pattern analysis
  const errorPatterns: Record<string, number> = {};
  for (const run of failedRuns) {
    const msg = run.ErrorMessage ?? "unknown error";
    // Extract first line or first 80 chars as pattern key
    const pattern = msg.split("\n")[0]?.slice(0, 80) ?? "unknown";
    errorPatterns[pattern] = (errorPatterns[pattern] ?? 0) + 1;
  }

  if (Object.keys(errorPatterns).length > 0) {
    sections.push("Error Pattern Analysis:");
    for (const [pattern, count] of Object.entries(errorPatterns).sort((a, b) => b[1] - a[1])) {
      sections.push(`  [${count}x] ${sanitizeForOutput(pattern)}`);
    }
    sections.push("");
  }

  // Failed runs table
  const headers = ["RunId", "StartedOn", "ExecTime", "Attempt", "ErrorMessage"];
  const rows = failedRuns.map(r => ({
    RunId: sanitizeForOutput((r.Id ?? "").slice(0, 12)),
    StartedOn: sanitizeForOutput(r.StartedOn?.toISOString?.() ?? "N/A").slice(0, 16),
    ExecTime: `${Math.round((r.ExecutionTime ?? 0) / 60)}m`,
    Attempt: String(r.Attempt ?? 0),
    ErrorMessage: sanitizeForOutput((r.ErrorMessage ?? "N/A").slice(0, 80)),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, failedRuns.length, rows.length, 0);

  const hints: string[] = [
    "Check CloudWatch Logs for full stack traces of failed runs",
    "Use tl_glue_job_inventory for an overview of all job health",
    `${Object.keys(errorPatterns).length} distinct error pattern(s) detected`,
    ...(failCount > succCount ? ["CRITICAL: More failures than successes — investigate root cause"] : []),
  ];

  return { content: trimmed, hints, pagination };
};
