import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerTrainingJobsParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListTrainingJobsCommand,
  DescribeTrainingJobCommand,
  type TrainingJobStatus,
  type SortBy,
  type SortOrder,
} from "@aws-sdk/client-sagemaker";

export const sagemakerTrainingJobsHandler = async (
  params: SagemakerTrainingJobsParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  // Single job deep-dive
  if (params.job_name) {
    const detail = await ctx.provider.sagemaker.send(
      new DescribeTrainingJobCommand({ TrainingJobName: params.job_name }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.TrainingJobName ?? params.job_name);
    const status = sanitizeForOutput(detail.TrainingJobStatus ?? "unknown");

    sections.push(`## Training Job: ${safeName}`);
    sections.push(`Status: ${status}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.TrainingJobArn ?? "")}`);

    // Timing
    const created = detail.CreationTime?.toISOString() ?? "unknown";
    const started = detail.TrainingStartTime?.toISOString() ?? "N/A";
    const ended = detail.TrainingEndTime?.toISOString() ?? "N/A";
    sections.push(`Created: ${sanitizeForOutput(created)}`);
    sections.push(`Training Start: ${sanitizeForOutput(started)}`);
    sections.push(`Training End: ${sanitizeForOutput(ended)}`);

    if (detail.TrainingStartTime && detail.TrainingEndTime) {
      const durationMs = detail.TrainingEndTime.getTime() - detail.TrainingStartTime.getTime();
      const durationMin = Math.round(durationMs / 60_000);
      sections.push(`Duration: ${durationMin} minutes`);
    }

    if (detail.BillableTimeInSeconds) {
      sections.push(`Billable Time: ${Math.round(detail.BillableTimeInSeconds / 60)} minutes`);
    }

    // Resources
    sections.push("");
    sections.push("## Resources");
    const rc = detail.ResourceConfig;
    if (rc) {
      sections.push(`Instance Type: ${sanitizeForOutput(rc.InstanceType ?? "")}`);
      sections.push(`Instance Count: ${rc.InstanceCount ?? 0}`);
      sections.push(`Volume Size: ${rc.VolumeSizeInGB ?? 0} GB`);
    }
    if (detail.StoppingCondition?.MaxRuntimeInSeconds) {
      sections.push(`Max Runtime: ${Math.round(detail.StoppingCondition.MaxRuntimeInSeconds / 3600)}h`);
    }

    // Algorithm
    sections.push("");
    sections.push("## Algorithm");
    if (detail.AlgorithmSpecification) {
      const algo = detail.AlgorithmSpecification;
      sections.push(`Training Image: ${sanitizeForOutput(algo.TrainingImage ?? "custom")}`);
      sections.push(`Input Mode: ${sanitizeForOutput(algo.TrainingInputMode ?? "")}`);
    }

    // Failure
    if (detail.FailureReason) {
      sections.push("");
      sections.push("## Failure");
      sections.push(`Reason: ${sanitizeForOutput(detail.FailureReason)}`);
    }

    // Metrics
    const metrics = detail.FinalMetricDataList ?? [];
    if (metrics.length > 0) {
      sections.push("");
      sections.push("## Final Metrics");
      for (const m of metrics.slice(0, 10)) {
        sections.push(`  ${sanitizeForOutput(m.MetricName ?? "")}: ${m.Value ?? 0}`);
      }
    }

    // Output
    if (detail.ModelArtifacts?.S3ModelArtifacts) {
      sections.push("");
      sections.push("## Output");
      sections.push(`Model Artifacts: ${sanitizeForOutput(detail.ModelArtifacts.S3ModelArtifacts)}`);
    }

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_sagemaker_model_inventory to inspect models created from this job",
        "Use tl_sagemaker_endpoint_health to check endpoints using the trained model",
        ...(status === "Failed" ? ["Check the FailureReason above and CloudWatch logs for more details"] : []),
      ],
      pagination,
    };
  }

  // List training jobs
  const listParams: { StatusEquals?: TrainingJobStatus; MaxResults?: number; SortBy?: SortBy; SortOrder?: SortOrder } = {
    MaxResults: params.limit ?? 20,
    SortBy: "CreationTime" as SortBy,
    SortOrder: "Descending" as SortOrder,
  };
  if (params.status_filter) {
    listParams.StatusEquals = params.status_filter as TrainingJobStatus;
  }

  const response = await ctx.provider.sagemaker.send(new ListTrainingJobsCommand(listParams));
  const jobs = response.TrainingJobSummaries ?? [];

  if (jobs.length === 0) {
    throw noDataError("training jobs", params.status_filter ? `status=${params.status_filter}` : "this account/region");
  }

  // Status distribution
  const statusCounts: Record<string, number> = {};
  for (const j of jobs) {
    const s = j.TrainingJobStatus ?? "unknown";
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## SageMaker Training Jobs (${jobs.length})`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = jobs.slice(0, maxResults);

  const headers = ["Name", "Status", "Created", "LastModified"];
  const rows = shown.map((j) => ({
    Name: sanitizeForOutput(j.TrainingJobName ?? ""),
    Status: sanitizeForOutput(j.TrainingJobStatus ?? "unknown"),
    Created: sanitizeForOutput(j.CreationTime?.toISOString().slice(0, 10) ?? ""),
    LastModified: sanitizeForOutput(j.LastModifiedTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, jobs.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_sagemaker_training_jobs with job_name for deep inspection of a specific job",
      "Use status_filter='Failed' to triage failed training jobs",
    ],
    pagination,
  };
};
