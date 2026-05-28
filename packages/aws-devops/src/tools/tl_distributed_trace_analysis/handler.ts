import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { DistributedTraceAnalysisParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetTraceSummariesCommand } from "@aws-sdk/client-xray";

export const distributedTraceAnalysisHandler = async (rawParams: DistributedTraceAnalysisParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const now = new Date();
  const startTime = params.start_time ? new Date(params.start_time) : new Date(now.getTime() - 3600_000);
  const endTime = params.end_time ? new Date(params.end_time) : now;

  const resp = await ctx.provider.xray.send(new GetTraceSummariesCommand({
    StartTime: startTime,
    EndTime: endTime,
  }));
  const traces = resp.TraceSummaries ?? [];

  const sections: string[] = [];
  sections.push(`## Distributed Trace Analysis (${traces.length} traces)`);
  sections.push(`Window: ${startTime.toISOString().slice(0, 19)} → ${endTime.toISOString().slice(0, 19)}`);

  for (const t of traces.slice(0, 20)) {
    const id = sanitizeForOutput(t.Id ?? "");
    const duration = (t.Duration ?? 0).toFixed(3);
    const status = t.Http?.HttpStatus ?? 0;
    const method = sanitizeForOutput(t.Http?.HttpMethod ?? "");
    const url = sanitizeForOutput(t.Http?.HttpURL ?? "");
    const flags = [t.HasFault && "FAULT", t.HasError && "ERROR"].filter(Boolean).join(",") || "OK";
    sections.push(`  ${id}: ${method} ${url} — ${status} (${duration}s) [${flags}]`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_xray_insight_summary for anomaly insights"], pagination };
};
