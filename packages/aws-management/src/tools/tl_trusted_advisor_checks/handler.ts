import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import type { TrustedAdvisorChecksParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import {
  DescribeTrustedAdvisorChecksCommand,
  DescribeTrustedAdvisorCheckSummariesCommand,
} from "@aws-sdk/client-support";

export const trustedAdvisorChecksHandler = async (rawParams: TrustedAdvisorChecksParams, ctx: ToolContext<AwsManagementProvider>): Promise<ToolResult> => {
  const params = rawParams;
  const language = params.language ?? "en";

  // Get all available checks
  const checksResp = await ctx.provider.support.send(
    new DescribeTrustedAdvisorChecksCommand({ language }),
  );
  const checks = checksResp.checks ?? [];

  if (checks.length === 0) {
    throw noDataError("Trusted Advisor checks", "this account (requires Business or Enterprise Support plan)");
  }

  // Get summaries for all checks
  const checkIds = checks.map((c) => c.id).filter((id): id is string => !!id);
  const summariesResp = await ctx.provider.support.send(
    new DescribeTrustedAdvisorCheckSummariesCommand({ checkIds }),
  );
  const summaries = summariesResp.summaries ?? [];

  // Build lookup map
  const summaryMap = new Map<string, typeof summaries[number]>();
  for (const s of summaries) {
    if (s.checkId) summaryMap.set(s.checkId, s);
  }

  // Category distribution
  const categoryCounts: Record<string, number> = {};
  const statusCounts: Record<string, number> = {};
  let errorCount = 0;
  let warningCount = 0;

  for (const check of checks) {
    const cat = check.category ?? "unknown";
    categoryCounts[cat] = (categoryCounts[cat] ?? 0) + 1;

    const summary = summaryMap.get(check.id ?? "");
    const status = summary?.status ?? "not_available";
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;

    if (status === "error") errorCount++;
    if (status === "warning") warningCount++;
  }

  const sections: string[] = [];
  sections.push(`## Trusted Advisor Checks (${checks.length} total)`);
  sections.push("");

  // Alert banner
  if (errorCount > 0 || warningCount > 0) {
    sections.push(`ATTENTION: ${errorCount} errors, ${warningCount} warnings detected`);
    sections.push("");
  }

  // Category distribution
  sections.push("Category Distribution:");
  for (const [cat, count] of Object.entries(categoryCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${cat}: ${count}`);
  }
  sections.push("");

  // Status distribution
  sections.push("Status Distribution:");
  for (const [st, count] of Object.entries(statusCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${st}: ${count}`);
  }
  sections.push("");

  // Checks table — prioritize errors and warnings
  const enriched = checks.map((c) => {
    const summary = summaryMap.get(c.id ?? "");
    return { check: c, summary, status: summary?.status ?? "not_available" };
  });

  enriched.sort((a, b) => {
    const priority: Record<string, number> = { error: 0, warning: 1, ok: 2, not_available: 3 };
    return (priority[a.status] ?? 4) - (priority[b.status] ?? 4);
  });

  const maxResults = getMaxResults("concise");
  const shown = enriched.slice(0, maxResults);

  const headers = ["Name", "Category", "Status", "FlaggedResources", "EstSavings"];
  const rows = shown.map((e) => {
    const flagged = e.summary?.resourcesSummary?.resourcesFlagged ?? 0;
    const savings = e.summary?.categorySpecificSummary?.costOptimizing?.estimatedMonthlySavings ?? 0;
    return {
      Name: sanitizeForOutput((e.check.name ?? "").slice(0, 50)),
      Category: sanitizeForOutput(e.check.category ?? ""),
      Status: sanitizeForOutput(e.status),
      FlaggedResources: `${flagged}`,
      EstSavings: savings > 0 ? `$${savings.toFixed(2)}` : "-",
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, checks.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_trusted_advisor_recommendations to get detailed results by category (cost, security, performance)",
    ...(errorCount > 0 ? ["PRIORITY: Address error-status checks first — they indicate active issues"] : []),
    "Trusted Advisor requires Business or Enterprise Support plan for all checks",
  ];

  return { content: trimmed, hints, pagination };
};
