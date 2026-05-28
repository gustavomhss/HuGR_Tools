import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { ListDashboardsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListDashboardsCommand } from "@aws-sdk/client-cloudwatch";

export const listDashboardsHandler = async (rawParams: ListDashboardsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.metrics.send(new ListDashboardsCommand({
    DashboardNamePrefix: params.dashboard_name_prefix,
  }));

  const dashboards = response.DashboardEntries ?? [];

  if (dashboards.length === 0) {
    throw noDataError("dashboards", params.dashboard_name_prefix ? `prefix=${params.dashboard_name_prefix}` : "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## CloudWatch Dashboards (${dashboards.length})`);
  sections.push("");

  const totalSize = dashboards.reduce((sum, d) => sum + (d.Size ?? 0), 0);
  sections.push(`Total dashboard body size: ${(totalSize / 1024).toFixed(1)}KB`);
  sections.push("");

  const shown = dashboards.slice(0, params.limit ?? 50);
  const headers = ["Name", "SizeKB", "LastModified"];
  const rows = shown.map(d => ({
    Name: sanitizeForOutput(d.DashboardName ?? ""),
    SizeKB: `${((d.Size ?? 0) / 1024).toFixed(1)}`,
    LastModified: d.LastModified?.toISOString().slice(0, 19) ?? "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, dashboards.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_get_dashboard to inspect a specific dashboard's widgets",
    "Use tl_dashboard_health_overview for a combined dashboard + alarm summary",
  ];

  return { content: trimmed, hints, pagination };
};
