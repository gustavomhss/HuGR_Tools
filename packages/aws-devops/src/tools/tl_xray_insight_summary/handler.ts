import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { XrayInsightSummaryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetInsightSummariesCommand } from "@aws-sdk/client-xray";

export const xrayInsightSummaryHandler = async (rawParams: XrayInsightSummaryParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const now = new Date();
  const startTime = params.start_time ? new Date(params.start_time) : new Date(now.getTime() - 86400_000);
  const endTime = params.end_time ? new Date(params.end_time) : now;

  const resp = await ctx.provider.xray.send(new GetInsightSummariesCommand({
    StartTime: startTime,
    EndTime: endTime,
    States: ["ACTIVE"],
  }));
  const insights = resp.InsightSummaries ?? [];

  const sections: string[] = [];
  sections.push(`## X-Ray Insight Summary (${insights.length} active insights)`);

  for (const ins of insights) {
    const id = sanitizeForOutput(ins.InsightId ?? "");
    const state = sanitizeForOutput(ins.State ?? "");
    const summary = sanitizeForOutput(ins.Summary ?? "");
    const group = sanitizeForOutput(ins.GroupName ?? "Default");
    sections.push(`\n  ${id} (${group}): ${state}`);
    sections.push(`  ${summary}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_distributed_trace_analysis for trace-level detail"], pagination };
};
