import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { SecurityHubInsightExplorerParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetInsightsCommand } from "@aws-sdk/client-securityhub";

export const securityhubInsightExplorerHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as SecurityHubInsightExplorerParams;
  const resp = await ctx.provider.securityhub.send(new GetInsightsCommand({ InsightArns: params.insight_arn ? [params.insight_arn] : undefined, MaxResults: 25 }));
  const insights = resp.Insights ?? [];
  if (insights.length === 0) throw noDataError("insights", "Security Hub");

  const headers = ["Name", "GroupBy", "Filters"];
  const rows = insights.map(i => ({
    Name: sanitizeForOutput(i.Name ?? ""),
    GroupBy: sanitizeForOutput(i.GroupByAttribute ?? ""),
    Filters: String(Object.keys(i.Filters ?? {}).length),
  }));

  const content = `## Security Hub Insights (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_security_findings_unified for detailed findings", "Use tl_security_posture_score for overall assessment"], pagination };
};
