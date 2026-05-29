import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { BuildEnvironmentAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListProjectsCommand, BatchGetProjectsCommand } from "@aws-sdk/client-codebuild";

export const buildEnvironmentAuditHandler = async (_rawParams: BuildEnvironmentAuditParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const listResp = await ctx.provider.codebuild.send(new ListProjectsCommand({}));
  const names = listResp.projects ?? [];

  const detailResp = names.length > 0
    ? await ctx.provider.codebuild.send(new BatchGetProjectsCommand({ names }))
    : null;
  const projects = detailResp?.projects ?? [];

  const sections: string[] = [];
  sections.push(`## Build Environment Audit (${projects.length} projects)`);

  for (const proj of projects) {
    const name = sanitizeForOutput(proj.name ?? "");
    const env = proj.environment;
    const image = sanitizeForOutput(env?.image ?? "");
    const privileged = env?.privilegedMode ? "privilegedMode:true" : "privilegedMode:false";
    const compute = sanitizeForOutput(env?.computeType ?? "");
    sections.push(`\n  ${name}: ${image} | ${compute} | ${privileged}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_build_project_inventory for full project listing"], pagination };
};
