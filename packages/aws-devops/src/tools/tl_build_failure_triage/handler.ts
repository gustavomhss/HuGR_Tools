import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { BuildFailureTriageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { ListBuildsForProjectCommand, BatchGetBuildsCommand } from "@aws-sdk/client-codebuild";

export const buildFailureTriageHandler = async (rawParams: BuildFailureTriageParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "project_name");
  const params = rawParams;

  const buildsListResp = await ctx.provider.codebuild.send(
    new ListBuildsForProjectCommand({ projectName: params.project_name }),
  );
  const buildIds = buildsListResp.ids ?? [];

  const recentIds = buildIds.slice(0, 10);
  const detailResp = recentIds.length > 0
    ? await ctx.provider.codebuild.send(new BatchGetBuildsCommand({ ids: recentIds }))
    : null;
  const builds = detailResp?.builds ?? [];
  const failed = builds.filter(b => b.buildStatus === "FAILED");

  const sections: string[] = [];
  sections.push(`## Build Failure Triage: ${sanitizeForOutput(params.project_name)}`);
  sections.push(`Recent builds: ${builds.length} | Failed: ${failed.length}`);

  for (const build of failed) {
    const id = sanitizeForOutput(build.id ?? "");
    const phases = (build.phases ?? []).filter(ph => ph.phaseStatus === "FAILED");
    const failedPhases = phases.map(ph => sanitizeForOutput(ph.phaseType ?? "")).join(", ");
    sections.push(`\n  ${id}: FAILED in ${failedPhases || "unknown phase"}`);
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_build_environment_audit for environment configuration review"], pagination };
};
