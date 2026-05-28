import type { ToolContext } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import type { EcrLifecycleAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { validateRequiredString } from "../../formatter/errors.js";
import { DescribeRepositoriesCommand, GetLifecyclePolicyCommand } from "@aws-sdk/client-ecr";

export const ecrLifecycleAuditHandler = async (rawParams: EcrLifecycleAuditParams, ctx: ToolContext<AwsDevopsProvider>) => {
  const p = rawParams as Record<string, unknown> | null | undefined;
  validateRequiredString(p, "repository_name");
  const params = rawParams;

  const [rRepo, rPolicy] = await Promise.allSettled([
    ctx.provider.ecr.send(new DescribeRepositoriesCommand({ repositoryNames: [params.repository_name] })),
    ctx.provider.ecr.send(new GetLifecyclePolicyCommand({ repositoryName: params.repository_name })),
  ]);

  const repo = rRepo.status === "fulfilled" ? rRepo.value.repositories?.[0] : null;
  const policyText = rPolicy.status === "fulfilled" ? rPolicy.value.lifecyclePolicyText : null;

  const sections: string[] = [];
  sections.push(`## ECR Lifecycle Audit: ${sanitizeForOutput(params.repository_name)}`);
  sections.push(`URI: ${sanitizeForOutput(repo?.repositoryUri ?? "N/A")}`);

  if (policyText) {
    try {
      const policy = JSON.parse(policyText);
      const rules = policy.rules ?? [];
      sections.push(`\nLifecycle Rules (${rules.length}):`);
      for (const rule of rules) {
        sections.push(`  ${rule.rulePriority}: ${sanitizeForOutput(rule.description ?? "no description")}`);
      }
    } catch {
      sections.push("\nLifecycle policy: present (unparseable)");
    }
  } else {
    sections.push("\nNo lifecycle policy configured");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);
  return { content: trimmed, hints: ["Use tl_ecr_repository_overview for repository listing"], pagination };
};
