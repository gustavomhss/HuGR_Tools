import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerPipelineStatusParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListPipelinesCommand,
  ListPipelineExecutionsCommand,
} from "@aws-sdk/client-sagemaker";

export const sagemakerPipelineStatusHandler = async (
  params: SagemakerPipelineStatusParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  // Pipeline execution history
  if (params.pipeline_name) {
    const response = await ctx.provider.sagemaker.send(
      new ListPipelineExecutionsCommand({
        PipelineName: params.pipeline_name,
        MaxResults: params.limit ?? 20,
        SortBy: "CreationTime",
        SortOrder: "Descending",
      }),
    );

    const executions = response.PipelineExecutionSummaries ?? [];

    if (executions.length === 0) {
      throw noDataError("pipeline executions", `pipeline=${params.pipeline_name}`);
    }

    // Status distribution
    const statusCounts: Record<string, number> = {};
    for (const ex of executions) {
      const s = ex.PipelineExecutionStatus ?? "unknown";
      statusCounts[s] = (statusCounts[s] ?? 0) + 1;
    }

    const sections: string[] = [];
    sections.push(`## Pipeline Executions: ${sanitizeForOutput(params.pipeline_name)} (${executions.length})`);
    sections.push("");

    sections.push("Execution Status Distribution:");
    for (const [s, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
      sections.push(`  ${s}: ${count}`);
    }
    sections.push("");

    // Failure rate
    const failedCount = statusCounts["Failed"] ?? 0;
    const totalCount = executions.length;
    const failureRate = totalCount > 0 ? ((failedCount / totalCount) * 100).toFixed(1) : "0.0";
    sections.push(`Failure Rate: ${failureRate}% (${failedCount}/${totalCount})`);
    sections.push("");

    const maxResults = getMaxResults("concise");
    const shown = executions.slice(0, maxResults);

    const headers = ["ExecutionID", "Status", "StartTime"];
    const rows = shown.map((ex) => {
      const displayArn = ex.PipelineExecutionArn ?? "";
      const executionId = displayArn.split("/").pop() ?? displayArn;
      return {
        ExecutionID: sanitizeForOutput(executionId).slice(0, 40),
        Status: sanitizeForOutput(ex.PipelineExecutionStatus ?? "unknown"),
        StartTime: sanitizeForOutput(ex.StartTime?.toISOString().slice(0, 19) ?? ""),
      };
    });

    sections.push(formatCSV(headers, rows));

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, executions.length, shown.length, 0);

    return {
      content: trimmed,
      hints: [
        ...(failedCount > 0 ? [`${failedCount} failed execution(s) detected. Check CloudWatch logs for failure details.`] : []),
        "Use tl_sagemaker_training_jobs to inspect training jobs from pipeline steps",
      ],
      pagination,
    };
  }

  // List all pipelines
  const response = await ctx.provider.sagemaker.send(
    new ListPipelinesCommand({
      MaxResults: params.limit ?? 20,
      SortBy: "CreationTime",
      SortOrder: "Descending",
    }),
  );

  const pipelines = response.PipelineSummaries ?? [];

  if (pipelines.length === 0) {
    throw noDataError("pipelines", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## SageMaker Pipelines (${pipelines.length})`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = pipelines.slice(0, maxResults);

  const headers = ["Name", "Created", "LastModified", "LastExecution"];
  const rows = shown.map((p) => ({
    Name: sanitizeForOutput(p.PipelineName ?? ""),
    Created: sanitizeForOutput(p.CreationTime?.toISOString().slice(0, 10) ?? ""),
    LastModified: sanitizeForOutput(p.LastModifiedTime?.toISOString().slice(0, 10) ?? ""),
    LastExecution: sanitizeForOutput(p.LastExecutionTime?.toISOString().slice(0, 10) ?? "never"),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, pipelines.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_sagemaker_pipeline_status with pipeline_name to see execution history",
      "Use tl_sagemaker_training_jobs to inspect training jobs from pipeline steps",
    ],
    pagination,
  };
};
