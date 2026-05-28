import type { ToolHandler } from "../../server.js";
import type { DeploymentReadinessParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { GetPipelineStateCommand } from "@aws-sdk/client-codepipeline";

export const deploymentReadinessHandler: ToolHandler = async (rawParams, ctx) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "pipeline_name");
  const params = rawParams as unknown as DeploymentReadinessParams;

  const stateResp = await ctx.codepipeline.send(
    new GetPipelineStateCommand({ name: params.pipeline_name }),
  );
  const stages = stateResp.stageStates ?? [];

  const sections: string[] = [];
  sections.push(`## Deployment Readiness: ${sanitizeForOutput(params.pipeline_name)}`);

  let ready = true;
  for (const stage of stages) {
    const sName = sanitizeForOutput(stage.stageName ?? "");
    const sStatus = sanitizeForOutput(stage.latestExecution?.status ?? "unknown");
    const ok = sStatus === "Succeeded" || sStatus === "InProgress";
    if (!ok) ready = false;
    sections.push(`  ${sName}: ${sStatus} ${ok ? "OK" : "BLOCKED"}`);
  }

  sections.push(`\nReadiness: ${ready ? "READY" : "NOT READY"}`);

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_pipeline_stage_analysis for detailed stage breakdown"], pagination };
};
