import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { ApiGatewayInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetRestApisCommand } from "@aws-sdk/client-api-gateway";

export const apiGatewayInventoryHandler = async (params: ApiGatewayInventoryParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const resp = await ctx.provider.apigateway.send(new GetRestApisCommand({}));
  const apis = resp.items ?? [];
  if (apis.length === 0) throw noDataError("REST APIs", "this account/region");

  const shown = apis.slice(0, params.limit ?? 50);
  const sections: string[] = [];
  sections.push(`## API Gateway Inventory (${shown.length}/${apis.length})`);
  for (const api of shown) {
    const name = sanitizeForOutput(api.name ?? "");
    const id = sanitizeForOutput(api.id ?? "");
    const types = (api.endpointConfiguration?.types ?? []).join(", ");
    sections.push(`  ${name} (${id}): ${sanitizeForOutput(types)}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_api_gateway_stage_drift for stage analysis"], pagination };
};
