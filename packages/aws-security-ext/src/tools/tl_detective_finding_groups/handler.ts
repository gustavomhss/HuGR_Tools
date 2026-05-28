import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { DetectiveFindingGroupsParams } from "./schema.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListIndicatorsCommand } from "@aws-sdk/client-detective";

export const detectiveFindingGroupsHandler = async (rawParams: DetectiveFindingGroupsParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "graph_arn");
  validateRequiredString(p, "entity_arn");
  const params = rawParams as unknown as DetectiveFindingGroupsParams;
  const limit = params.limit ?? 30;

  const resp = await ctx.provider.detective.send(new ListIndicatorsCommand({
    GraphArn: params.graph_arn,
    InvestigationId: params.entity_arn,
    MaxResults: limit,
  }));

  const indicators = resp.Indicators ?? [];
  if (indicators.length === 0) throw noDataError("indicators", "Detective");

  const headers = ["Type", "Key", "Value"];
  const rows = indicators.map(ind => ({
    Type: sanitizeForOutput(ind.IndicatorType ?? ""),
    Key: sanitizeForOutput(ind.IndicatorDetail ? JSON.stringify(ind.IndicatorDetail).slice(0, 100) : ""),
    Value: sanitizeForOutput(ind.IndicatorType ?? ""),
  }));

  const content = `## Detective Indicators (${rows.length})\n\nGraph: ${sanitizeForOutput(params.graph_arn)}\nEntity: ${sanitizeForOutput(params.entity_arn)}\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_detective_graph_investigation to list available graphs and members",
      "Indicators reveal behavioral patterns linked to the investigated entity",
    ],
    pagination,
  };
};
