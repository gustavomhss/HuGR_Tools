import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { PipelineExecutionHistoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListPipelineExecutionsCommand } from "@aws-sdk/client-codepipeline";

export const pipelineExecutionHistoryHandler = async (rawParams: PipelineExecutionHistoryParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "pipeline_name");
  const params = rawParams;
  const resp = await ctx.provider.codepipeline.send(new ListPipelineExecutionsCommand({ pipelineName: params.pipeline_name }));
  const execs = resp.pipelineExecutionSummaries ?? [];
  const sections: string[] = [];
  sections.push(`## Pipeline Execution History: ${sanitizeForOutput(params.pipeline_name)}`);
  for (const ex of execs.slice(0, 20)) {
    const id = sanitizeForOutput(ex.pipelineExecutionId ?? "");
    const status = sanitizeForOutput(ex.status ?? "");
    const trigger = sanitizeForOutput(ex.trigger?.triggerType ?? "unknown");
    sections.push(`  ${id}: ${status} (trigger: ${trigger})`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_pipeline_stage_analysis for stage-level breakdown"], pagination };
};
