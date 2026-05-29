import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import type { FailedJobTriageParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { ListJobsCommand, DescribeJobsCommand } from "@aws-sdk/client-batch";

export const failedJobTriageHandler = async (
  params: FailedJobTriageParams,
  ctx: ToolContext<BatchProvider>,
): Promise<ToolResult> => {
  const p = params as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "job_queue");

  const listResponse = await ctx.provider.batch.send(new ListJobsCommand({
    jobQueue: params.job_queue,
    jobStatus: "FAILED",
    maxResults: Math.min(params.limit ?? 20, 100),
  }));

  const jobSummaries = listResponse.jobSummaryList ?? [];
  if (jobSummaries.length === 0) {
    throw noDataError("failed jobs", `queue ${params.job_queue}`);
  }

  // Get detailed info for up to 10 jobs
  const jobIds = jobSummaries.slice(0, 10).map(j => j.jobId!).filter(Boolean);
  let detailedJobs: Array<{ statusReason?: string }> = [];

  if (jobIds.length > 0) {
    const descResponse = await ctx.provider.batch.send(new DescribeJobsCommand({
      jobs: jobIds,
    }));
    detailedJobs = (descResponse.jobs ?? []) as unknown as Array<{ statusReason?: string }>;
  }

  // Aggregate failure reasons
  const reasonCounts: Record<string, number> = {};
  for (const job of detailedJobs) {
    const reason = job.statusReason ?? "Unknown";
    const shortReason = reason.slice(0, 60);
    reasonCounts[shortReason] = (reasonCounts[shortReason] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Failed Jobs in ${sanitizeForOutput(params.job_queue)} (${jobSummaries.length})`);
  sections.push("");

  if (Object.keys(reasonCounts).length > 0) {
    sections.push("Failure Reasons:");
    for (const [reason, count] of Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])) {
      sections.push(`  ${count}x ${reason}`);
    }
    sections.push("");
  }

  const maxResults = getMaxResults("concise");
  const shown = jobSummaries.slice(0, maxResults);

  const headers = ["JobID", "Name", "Status", "Reason", "CreatedAt"];
  const rows = shown.map(job => ({
    JobID: sanitizeForOutput(job.jobId ?? ""),
    Name: sanitizeForOutput(job.jobName ?? ""),
    Status: sanitizeForOutput(job.status ?? ""),
    Reason: sanitizeForOutput((job.statusReason ?? "").slice(0, 50)),
    CreatedAt: job.createdAt ? new Date(job.createdAt).toISOString().slice(0, 16) : "-",
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, jobSummaries.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_job_definition_inventory to check the job definition configuration",
    "Use tl_compute_environment_status to verify compute environment health",
    "Common causes: OOM kills (exit 137), container image pull failures, IAM permission errors",
    `${jobSummaries.length} failed job(s) found — review failure reasons above`,
  ];

  return { content: trimmed, hints, pagination };
};
