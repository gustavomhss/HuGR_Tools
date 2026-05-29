import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import type { SagemakerModelInventoryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  ListModelsCommand,
  DescribeModelCommand,
} from "@aws-sdk/client-sagemaker";

export const sagemakerModelInventoryHandler = async (
  params: SagemakerModelInventoryParams,
  ctx: ToolContext<SageMakerProvider>,
): Promise<ToolResult> => {

  // Single model deep-dive
  if (params.model_name) {
    const detail = await ctx.provider.sagemaker.send(
      new DescribeModelCommand({ ModelName: params.model_name }),
    );

    const sections: string[] = [];
    const safeName = sanitizeForOutput(detail.ModelName ?? params.model_name);

    sections.push(`## Model: ${safeName}`);
    sections.push(`ARN: ${sanitizeForOutput(detail.ModelArn ?? "")}`);
    sections.push(`Created: ${sanitizeForOutput(detail.CreationTime?.toISOString() ?? "unknown")}`);
    sections.push(`Execution Role: ${sanitizeForOutput(detail.ExecutionRoleArn ?? "")}`);

    // Primary container
    if (detail.PrimaryContainer) {
      const pc = detail.PrimaryContainer;
      sections.push("");
      sections.push("## Primary Container");
      if (pc.Image) sections.push(`Image: ${sanitizeForOutput(pc.Image)}`);
      if (pc.ModelDataUrl) sections.push(`Model Data: ${sanitizeForOutput(pc.ModelDataUrl)}`);
      if (pc.Environment) {
        const envKeys = Object.keys(pc.Environment);
        sections.push(`Environment Variables: ${envKeys.length} (${envKeys.slice(0, 5).map(k => sanitizeForOutput(k)).join(", ")}${envKeys.length > 5 ? "..." : ""})`);
      }
    }

    // Additional containers (multi-model / inference pipeline)
    const containers = detail.Containers ?? [];
    if (containers.length > 0) {
      sections.push("");
      sections.push(`## Inference Pipeline (${containers.length} containers)`);
      for (let i = 0; i < containers.length; i++) {
        const c = containers[i]!;
        sections.push(`  ${i + 1}. ${sanitizeForOutput(c.Image ?? "unknown")}${c.ModelDataUrl ? ` -> ${sanitizeForOutput(c.ModelDataUrl)}` : ""}`);
      }
    }

    // VPC config
    if (detail.VpcConfig) {
      sections.push("");
      sections.push("## VPC Config");
      sections.push(`Subnets: ${detail.VpcConfig.Subnets?.length ?? 0}`);
      sections.push(`Security Groups: ${detail.VpcConfig.SecurityGroupIds?.length ?? 0}`);
    }

    // Network isolation
    sections.push("");
    sections.push("## Security");
    sections.push(`Network Isolation: ${detail.EnableNetworkIsolation ? "ENABLED" : "DISABLED"}`);

    const content = sections.join("\n");
    const budget = getTokenBudget("detailed");
    const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

    return {
      content: trimmed,
      hints: [
        "Use tl_sagemaker_endpoint_health to check endpoints using this model",
        "Use tl_sagemaker_training_jobs to find the training job that produced this model",
        ...(!detail.EnableNetworkIsolation ? ["Consider enabling network isolation for production models"] : []),
      ],
      pagination,
    };
  }

  // List all models
  const response = await ctx.provider.sagemaker.send(
    new ListModelsCommand({
      MaxResults: params.limit ?? 20,
      SortBy: "CreationTime",
      SortOrder: "Descending",
    }),
  );
  const models = response.Models ?? [];

  if (models.length === 0) {
    throw noDataError("models", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## SageMaker Models (${models.length})`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = models.slice(0, maxResults);

  const headers = ["Name", "Created"];
  const rows = shown.map((m) => ({
    Name: sanitizeForOutput(m.ModelName ?? ""),
    Created: sanitizeForOutput(m.CreationTime?.toISOString().slice(0, 10) ?? ""),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, models.length, shown.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_sagemaker_model_inventory with model_name for deep inspection",
      "Use tl_sagemaker_endpoint_health to see which endpoints are serving these models",
    ],
    pagination,
  };
};
