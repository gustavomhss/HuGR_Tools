import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { ProvisionedThroughputStatusParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListProvisionedModelThroughputsCommand } from "@aws-sdk/client-bedrock";

export const provisionedThroughputStatusHandler = async (rawParams: ProvisionedThroughputStatusParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ProvisionedThroughputStatusParams;
  const limit = params.limit ?? 20;

  const response = await ctx.provider.bedrock.send(new ListProvisionedModelThroughputsCommand({ maxResults: Math.min(limit, 100) }));
  const throughputs = response.provisionedModelSummaries ?? [];

  if (throughputs.length === 0) {
    throw noDataError("provisioned throughputs", "Bedrock");
  }

  const sections: string[] = [];
  sections.push(`## Provisioned Throughput Status (${throughputs.length})`);
  sections.push("");

  const headers = ["Name", "ModelArn", "ModelUnits", "Status", "CommitmentDuration", "CreatedAt"];
  const rows = throughputs.map(t => ({
    Name: sanitizeForOutput(t.provisionedModelName ?? ""),
    ModelArn: sanitizeForOutput(t.modelArn ?? "").slice(0, 60),
    ModelUnits: String(t.desiredModelUnits ?? 0),
    Status: sanitizeForOutput(t.status ?? ""),
    CommitmentDuration: sanitizeForOutput(t.commitmentDuration ?? "N/A"),
    CreatedAt: sanitizeForOutput(t.creationTime?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, throughputs.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_model_catalog to see available models for provisioning",
      "Provisioned throughput guarantees consistent latency at fixed cost",
    ],
    pagination,
  };
};
