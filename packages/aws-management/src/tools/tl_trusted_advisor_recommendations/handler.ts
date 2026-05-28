import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { TrustedAdvisorRecommendationsParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  DescribeTrustedAdvisorChecksCommand,
  DescribeTrustedAdvisorCheckResultCommand,
} from "@aws-sdk/client-support";

export const trustedAdvisorRecommendationsHandler = async (rawParams: TrustedAdvisorRecommendationsParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const category = params.category;
  const language = params.language ?? "en";
  const limit = params.limit ?? 10;

  // Get all checks
  const checksResp = await ctx.provider.support.send(
    new DescribeTrustedAdvisorChecksCommand({ language }),
  );
  const allChecks = checksResp.checks ?? [];

  // Filter by category
  const categoryChecks = allChecks.filter((c) => c.category === category);
  if (categoryChecks.length === 0) {
    throw noDataError(`${category} checks`, "Trusted Advisor (requires Business or Enterprise Support plan)");
  }

  const sections: string[] = [];
  sections.push(`## Trusted Advisor: ${sanitizeForOutput(category)} (${categoryChecks.length} checks)`);
  sections.push("");

  // Fetch detailed results for each check (limited by limit)
  const checksToInspect = categoryChecks.slice(0, limit);
  const results = await Promise.allSettled(
    checksToInspect.map((check) =>
      ctx.provider.support.send(
        new DescribeTrustedAdvisorCheckResultCommand({
          checkId: check.id!,
          language,
        }),
      ),
    ),
  );

  let totalSavings = 0;
  let totalFlagged = 0;
  let errorChecks = 0;
  let warningChecks = 0;

  for (let i = 0; i < checksToInspect.length; i++) {
    const check = checksToInspect[i]!;
    const resultEntry = results[i]!;

    if (resultEntry.status === "rejected") {
      sections.push(`### ${sanitizeForOutput(check.name ?? "")}`);
      sections.push(`  Status: unavailable`);
      sections.push("");
      continue;
    }

    const result = resultEntry.value.result;
    if (!result) continue;

    const status = result.status ?? "not_available";
    const flagged = result.flaggedResources ?? [];
    const savings = result.categorySpecificSummary?.costOptimizing?.estimatedMonthlySavings ?? 0;

    totalSavings += savings;
    totalFlagged += flagged.length;
    if (status === "error") errorChecks++;
    if (status === "warning") warningChecks++;

    // Only show details for checks with flagged resources
    if (status === "ok" && flagged.length === 0) continue;

    sections.push(`### ${sanitizeForOutput(check.name ?? "")}`);
    sections.push(`  Status: ${sanitizeForOutput(status)} | Flagged: ${flagged.length}`);
    if (savings > 0) {
      sections.push(`  Estimated Monthly Savings: $${savings.toFixed(2)}`);
    }
    if (check.description) {
      sections.push(`  Description: ${sanitizeForOutput(check.description.slice(0, 120))}`);
    }

    // Show flagged resources (up to 5 per check)
    const shownResources = flagged.slice(0, 5);
    if (shownResources.length > 0) {
      sections.push("  Flagged Resources:");
      for (const fr of shownResources) {
        const meta = fr.metadata ?? [];
        const region = sanitizeForOutput(fr.region ?? "");
        const resourceId = sanitizeForOutput(fr.resourceId ?? "");
        const metaStr = meta
          .slice(0, 4)
          .map((m) => sanitizeForOutput(String(m).slice(0, 50)))
          .join(" | ");
        sections.push(`    ${resourceId}${region ? ` (${region})` : ""}`);
        if (metaStr) sections.push(`      ${metaStr}`);
      }
      if (flagged.length > 5) {
        sections.push(`    ... and ${flagged.length - 5} more`);
      }
    }
    sections.push("");
  }

  // Summary at top
  const summaryLines: string[] = [];
  if (category === "cost_optimizing" && totalSavings > 0) {
    summaryLines.push(`Total Estimated Monthly Savings: $${totalSavings.toFixed(2)}`);
  }
  summaryLines.push(`Checks with Issues: ${errorChecks} errors, ${warningChecks} warnings`);
  summaryLines.push(`Total Flagged Resources: ${totalFlagged}`);

  // Insert summary after header
  sections.splice(2, 0, ...summaryLines, "");

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, categoryChecks.length, checksToInspect.length, 0);

  const categoryHints: Record<string, string[]> = {
    cost_optimizing: [
      "Review flagged resources for immediate cost savings",
      "Consider Reserved Instances for consistently running workloads",
    ],
    security: [
      "Address error-status security checks immediately",
      "Review IAM policies and security group configurations",
    ],
    performance: [
      "Check for underprovisioned resources (CPU, memory, I/O)",
      "Review CloudFront and caching configurations",
    ],
    fault_tolerance: [
      "Ensure multi-AZ deployments for production workloads",
      "Review backup and snapshot configurations",
    ],
    service_limits: [
      "Request quota increases before hitting limits",
      "Monitor usage trends to predict future limit needs",
    ],
  };

  const hints: string[] = [
    "Use tl_trusted_advisor_checks for a cross-category overview",
    ...(categoryHints[category] ?? []),
  ];

  return { content: trimmed, hints, pagination };
};
