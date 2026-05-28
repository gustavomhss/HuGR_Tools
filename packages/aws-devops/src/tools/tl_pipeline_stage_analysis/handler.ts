import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { PipelineStageAnalysisParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetPipelineStateCommand } from "@aws-sdk/client-codepipeline";

export const pipelineStageAnalysisHandler = async (rawParams: PipelineStageAnalysisParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "pipeline_name");
  const params = rawParams;

  const stateResp = await ctx.provider.codepipeline.send(
    new GetPipelineStateCommand({ name: params.pipeline_name }),
  );
  const stages = stateResp.stageStates ?? [];

  const sections: string[] = [];
  sections.push(`## Pipeline Stage Analysis: ${sanitizeForOutput(params.pipeline_name)}`);

  for (const stage of stages) {
    const sName = sanitizeForOutput(stage.stageName ?? "");
    const sStatus = sanitizeForOutput(stage.latestExecution?.status ?? "unknown");
    sections.push(`\n### ${sName} — ${sStatus}`);

    for (const action of stage.actionStates ?? []) {
      const aName = sanitizeForOutput(action.actionName ?? "");
      const aStatus = sanitizeForOutput(action.latestExecution?.status ?? "unknown");
      const error = action.latestExecution?.errorDetails?.message;
      sections.push(`  ${aName}: ${aStatus}${error ? ` (${sanitizeForOutput(error)})` : ""}`);
    }
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_pipeline_execution_history for execution timeline"], pagination };
};
