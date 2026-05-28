import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { BuildProjectInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListProjectsCommand, BatchGetProjectsCommand } from "@aws-sdk/client-codebuild";

export const buildProjectInventoryHandler = async (rawParams: BuildProjectInventoryParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;

  const listResp = await ctx.provider.codebuild.send(new ListProjectsCommand({}));
  const names = listResp.projects ?? [];
  if (names.length === 0) throw noDataError("build projects", "this account/region");

  const shown = names.slice(0, params.max_projects ?? 50);
  const detailResp = await ctx.provider.codebuild.send(new BatchGetProjectsCommand({ names: shown }));
  const projects = detailResp.projects ?? [];

  const sections: string[] = [];
  sections.push(`## Build Project Inventory (${projects.length})`);

  for (const proj of projects) {
    const name = sanitizeForOutput(proj.name ?? "");
    const env = proj.environment;
    const compute = sanitizeForOutput(env?.computeType ?? "");
    const image = sanitizeForOutput(env?.image ?? "");
    const type = sanitizeForOutput(env?.type ?? "");
    sections.push(`\n  ${name}: ${type} (${compute}, ${image})`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_build_failure_triage for build failure analysis"], pagination };
};
