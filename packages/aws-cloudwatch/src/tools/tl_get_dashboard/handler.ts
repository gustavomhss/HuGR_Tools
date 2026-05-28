import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { GetDashboardParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString, noDataError } from "../../formatter/errors.js";
import { GetDashboardCommand } from "@aws-sdk/client-cloudwatch";

export const getDashboardHandler = async (rawParams: GetDashboardParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  validateRequiredString(rawParams, "dashboard_name", "Dashboard name");

  const params = rawParams;

  const response = await ctx.provider.metrics.send(new GetDashboardCommand({
    DashboardName: params.dashboard_name,
  }));

  if (!response.DashboardBody) {
    throw noDataError("dashboard", params.dashboard_name);
  }

  let dashboardBody: Record<string, unknown>;
  try {
    dashboardBody = JSON.parse(response.DashboardBody) as Record<string, unknown>;
  } catch {
    throw noDataError("dashboard body", params.dashboard_name);
  }

  const widgets = (dashboardBody.widgets ?? []) as Array<Record<string, unknown>>;

  const sections: string[] = [];
  sections.push(`## Dashboard: ${sanitizeForOutput(response.DashboardName ?? params.dashboard_name)}`);
  sections.push(`Widgets: ${widgets.length}`);
  sections.push("");

  // Widget summary
  const typeCounts: Record<string, number> = {};
  for (const w of widgets) {
    const wType = String(w.type ?? "unknown");
    typeCounts[wType] = (typeCounts[wType] ?? 0) + 1;
  }
  sections.push("Widget Types:");
  for (const [wType, count] of Object.entries(typeCounts)) {
    sections.push(`  ${wType}: ${count}`);
  }
  sections.push("");

  // List each widget
  sections.push("## Widgets");
  for (const [idx, w] of widgets.entries()) {
    const props = w.properties as Record<string, unknown> | undefined;
    const title = sanitizeForOutput(props?.title ?? `Widget ${idx + 1}`);
    const wType = sanitizeForOutput(String(w.type ?? "unknown"));

    sections.push(`${idx + 1}. [${wType}] ${title}`);

    // Extract metric references
    if (props?.metrics && Array.isArray(props.metrics)) {
      const metricList = (props.metrics as unknown[][]).slice(0, 5);
      for (const metric of metricList) {
        if (Array.isArray(metric) && metric.length >= 2) {
          sections.push(`   - ${sanitizeForOutput(String(metric[0]))}/${sanitizeForOutput(String(metric[1]))}`);
        }
      }
      if ((props.metrics as unknown[]).length > 5) {
        sections.push(`   ... and ${(props.metrics as unknown[]).length - 5} more metrics`);
      }
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, widgets.length, widgets.length, 0);

  const hints: string[] = [
    "Use tl_get_metric_data to query specific metrics referenced in this dashboard",
    "Use tl_describe_alarms to check alarm coverage for dashboard metrics",
  ];

  return { content: trimmed, hints, pagination };
};
