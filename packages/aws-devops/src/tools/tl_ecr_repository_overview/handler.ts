import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { EcrRepositoryOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeRepositoriesCommand } from "@aws-sdk/client-ecr";

export const ecrRepositoryOverviewHandler = async (rawParams: EcrRepositoryOverviewParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const params = rawParams;
  const resp = await ctx.provider.ecr.send(new DescribeRepositoriesCommand({ maxResults: params.max_results ?? 50 }));
  const repos = resp.repositories ?? [];
  if (repos.length === 0) throw noDataError("ECR repositories", "this account/region");

  const sections: string[] = [];
  sections.push(`## ECR Repository Overview (${repos.length})`);
  for (const repo of repos) {
    const name = sanitizeForOutput(repo.repositoryName ?? "");
    const mutability = sanitizeForOutput(repo.imageTagMutability ?? "");
    const scan = repo.imageScanningConfiguration?.scanOnPush ? "scan-on-push" : "no-scan";
    sections.push(`  ${name}: ${mutability}, ${scan}`);
  }
  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_container_image_scan for vulnerability scan results"], pagination };
};
