import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { MacieFindingSummaryParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListFindingsCommand, GetFindingStatisticsCommand } from "@aws-sdk/client-macie2";

const SEVERITY_MAP: Record<string, string> = { low: "Low", medium: "Medium", high: "High" };

export const macieFindingSummaryHandler = async (rawParams: MacieFindingSummaryParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as MacieFindingSummaryParams;
  const sevFilter = SEVERITY_MAP[params.severity ?? "medium"] ?? "Medium";
  const limit = params.limit ?? 25;

  // Get finding statistics for overview
  const statsResp = await ctx.provider.macie.send(new GetFindingStatisticsCommand({
    groupBy: "severity.description",
  }));
  const countsBySev = statsResp.countsByGroup ?? [];

  // List findings filtered by severity
  const criterionValue: Record<string, { eq?: string[] }> = {};
  if (sevFilter !== "Low") {
    const sevValues = sevFilter === "High" ? ["High"] : ["Medium", "High"];
    criterionValue["severity.description"] = { eq: sevValues };
  }

  const listResp = await ctx.provider.macie.send(new ListFindingsCommand({
    findingCriteria: { criterion: criterionValue },
    maxResults: limit,
    sortCriteria: { attributeName: "severity.description", orderBy: "DESC" },
  }));
  const findingIds = listResp.findingIds ?? [];

  // Build statistics summary
  const statsHeaders = ["Severity", "Count"];
  const statsRows = countsBySev.map(g => ({
    Severity: sanitizeForOutput(g.groupKey ?? ""),
    Count: String(g.count ?? 0),
  }));

  const totalFindings = countsBySev.reduce((sum, g) => sum + (g.count ?? 0), 0);

  let content = `## Macie Finding Summary\n\nTotal findings: ${totalFindings}\n`;
  content += `Filter: severity >= ${sevFilter}\n`;
  content += `Matching finding IDs: ${findingIds.length}\n\n`;
  content += `### Findings by Severity\n\n${formatCSV(statsHeaders, statsRows)}`;

  if (findingIds.length === 0 && totalFindings === 0) {
    throw noDataError("findings", "Macie");
  }

  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalFindings, findingIds.length, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_macie_sensitive_data_scan for classification job details",
      "Use tl_macie_bucket_inventory for S3 bucket classification status",
    ],
    pagination,
  };
};
