import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { ApiGatewayStageDriftParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetRestApisCommand, GetStagesCommand } from "@aws-sdk/client-api-gateway";

export const apiGatewayStageDriftHandler = async (params: ApiGatewayStageDriftParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  validateRequiredString(params as Record<string, unknown>, "rest_api_id");

  const [rApis, rStages] = await Promise.allSettled([
    ctx.provider.apigateway.send(new GetRestApisCommand({})),
    ctx.provider.apigateway.send(new GetStagesCommand({ restApiId: params.rest_api_id })),
  ]);

  const apis = rApis.status === "fulfilled" ? rApis.value.items ?? [] : [];
  const stages = rStages.status === "fulfilled" ? rStages.value.item ?? [] : [];
  const apiName = apis.find(a => a.id === params.rest_api_id)?.name ?? params.rest_api_id;

  const sections: string[] = [];
  sections.push(`## API Gateway Stage Drift: ${sanitizeForOutput(apiName)}`);
  sections.push(`Stages: ${stages.length}`);

  for (const stage of stages) {
    const name = sanitizeForOutput(stage.stageName ?? "");
    const depId = sanitizeForOutput(stage.deploymentId ?? "none");
    const updated = stage.lastUpdatedDate ? stage.lastUpdatedDate.toISOString().slice(0, 19) : "unknown";
    sections.push(`\n  ${name} — deployment: ${depId} (updated: ${updated})`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_api_gateway_inventory for full API listing"], pagination };
};
