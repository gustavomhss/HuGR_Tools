import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import type { ApiGatewayUsageAnalysisParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetRestApisCommand, GetUsagePlansCommand } from "@aws-sdk/client-api-gateway";

export const apiGatewayUsageAnalysisHandler = async (params: ApiGatewayUsageAnalysisParams, ctx: ToolContext<AwsNetworkingProvider>): Promise<ToolResult> => {
  const [rApis, rPlans] = await Promise.allSettled([
    ctx.provider.apigateway.send(new GetRestApisCommand({})),
    ctx.provider.apigateway.send(new GetUsagePlansCommand({})),
  ]);
  const apis = rApis.status === "fulfilled" ? rApis.value.items ?? [] : [];
  const plans = rPlans.status === "fulfilled" ? rPlans.value.items ?? [] : [];
  const sections: string[] = [];
  sections.push(`## API Gateway Usage Analysis`);
  sections.push(`APIs: ${apis.length} | Usage Plans: ${plans.length}`);
  for (const plan of plans) {
    const name = sanitizeForOutput(plan.name ?? "");
    const rate = plan.throttle?.rateLimit ?? 0;
    const burst = plan.throttle?.burstLimit ?? 0;
    const quota = plan.quota?.limit ?? 0;
    const period = sanitizeForOutput(plan.quota?.period ?? "");
    sections.push(`  ${name}: rate=${rate} burst=${burst} quota=${quota}/${period}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_api_gateway_inventory for API listing"], pagination };
};
