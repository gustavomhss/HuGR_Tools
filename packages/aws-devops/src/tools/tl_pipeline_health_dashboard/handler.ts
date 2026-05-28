import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { PipelineHealthDashboardParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListPipelinesCommand, GetPipelineStateCommand } from "@aws-sdk/client-codepipeline";

export const pipelineHealthDashboardHandler = async (rawParams: PipelineHealthDashboardParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;

  const pipesResp = await ctx.provider.codepipeline.send(new ListPipelinesCommand({}));
  const pipes = pipesResp.pipelines ?? [];
  if (pipes.length === 0) throw noDataError("pipelines", "this account/region");

  const shown = pipes.slice(0, params.max_pipelines ?? 50);
  const sections: string[] = [];
  sections.push(`## Pipeline Health Dashboard (${shown.length}/${pipes.length})`);

  for (const pipe of shown) {
    const name = pipe.name ?? "";
    const stateResp = await ctx.provider.codepipeline.send(new GetPipelineStateCommand({ name }));
    const stages = stateResp.stageStates ?? [];
    const stageStatuses = stages.map(s => `${sanitizeForOutput(s.stageName ?? "")}:${sanitizeForOutput(s.latestExecution?.status ?? "?")}`).join(", ");
    sections.push(`\n  ${sanitizeForOutput(name)}: ${stageStatuses}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_pipeline_stage_analysis for stage-level detail"], pagination };
};
