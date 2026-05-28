import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { ModelEvaluationResultsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListEvaluationJobsCommand } from "@aws-sdk/client-bedrock";

export const modelEvaluationResultsHandler = async (rawParams: ModelEvaluationResultsParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ModelEvaluationResultsParams;
  const limit = params.limit ?? 20;

  const response = await ctx.provider.bedrock.send(new ListEvaluationJobsCommand({ maxResults: Math.min(limit, 100) }));
  const jobs = response.jobSummaries ?? [];

  if (jobs.length === 0) {
    throw noDataError("evaluation jobs", "Bedrock");
  }

  const statusCounts: Record<string, number> = {};
  for (const j of jobs) {
    const status = j.status ?? "Unknown";
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Model Evaluation Results (${jobs.length} jobs)`);
  sections.push("");

  sections.push("Status Distribution:");
  for (const [s, c] of Object.entries(statusCounts)) {
    sections.push(`  ${s}: ${c}`);
  }
  sections.push("");

  const headers = ["JobName", "Status", "EvalTaskType", "CreatedAt"];
  const rows = jobs.map(j => ({
    JobName: sanitizeForOutput(j.jobName ?? ""),
    Status: sanitizeForOutput(j.status ?? ""),
    EvalTaskType: sanitizeForOutput((j.evaluationTaskTypes ?? []).join(", ")),
    CreatedAt: sanitizeForOutput(j.creationTime?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, jobs.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_model_catalog to see available models to evaluate",
      "Use tl_custom_model_inventory to check fine-tuned model results",
    ],
    pagination,
  };
};
