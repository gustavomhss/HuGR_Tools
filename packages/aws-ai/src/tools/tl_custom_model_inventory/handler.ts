import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import type { CustomModelInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListCustomModelsCommand } from "@aws-sdk/client-bedrock";

export const customModelInventoryHandler = async (rawParams: CustomModelInventoryParams, ctx: ToolContext<AwsAiProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as CustomModelInventoryParams;
  const limit = params.limit ?? 20;

  const response = await ctx.provider.bedrock.send(new ListCustomModelsCommand({ maxResults: Math.min(limit, 100) }));
  const models = response.modelSummaries ?? [];

  if (models.length === 0) {
    throw noDataError("custom models", "Bedrock");
  }

  const sections: string[] = [];
  sections.push(`## Custom Model Inventory (${models.length} models)`);
  sections.push("");

  const headers = ["ModelName", "ModelArn", "BaseModel", "CustomizationType", "CreationTime"];
  const rows = models.map(m => ({
    ModelName: sanitizeForOutput(m.modelName ?? ""),
    ModelArn: sanitizeForOutput(m.modelArn ?? "").slice(0, 80),
    BaseModel: sanitizeForOutput(m.baseModelName ?? ""),
    CustomizationType: sanitizeForOutput(m.customizationType ?? ""),
    CreationTime: sanitizeForOutput(m.creationTime?.toISOString().slice(0, 10) ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, models.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_model_catalog to see available foundation models",
      "Use tl_model_evaluation_results to review model evaluations",
    ],
    pagination,
  };
};
