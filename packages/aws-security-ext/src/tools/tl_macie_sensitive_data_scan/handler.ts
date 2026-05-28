import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import type { MacieSensitiveDataScanParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { ListClassificationJobsCommand } from "@aws-sdk/client-macie2";

export const macieSensitiveDataScanHandler = async (rawParams: MacieSensitiveDataScanParams, ctx: ToolContext<AwsSecurityExtProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as MacieSensitiveDataScanParams;
  const limit = params.limit ?? 20;

  // Build filter criteria
  const filterCriteria: Record<string, unknown> = {};
  if (params.job_status) {
    filterCriteria.jobStatus = [{ comparator: "EQ", value: params.job_status.toUpperCase() }];
  }

  const listResp = await ctx.provider.macie.send(new ListClassificationJobsCommand({
    filterCriteria: Object.keys(filterCriteria).length > 0 ? filterCriteria : undefined,
    maxResults: limit,
    sortCriteria: { attributeName: "createdAt", orderBy: "DESC" },
  }));
  const jobs = listResp.items ?? [];
  if (jobs.length === 0) throw noDataError("classification jobs", "Macie");

  const headers = ["JobId", "Name", "Status", "Type", "Created"];
  const rows = jobs.map(j => ({
    JobId: sanitizeForOutput(j.jobId ?? ""),
    Name: sanitizeForOutput(j.name ?? ""),
    Status: sanitizeForOutput(j.jobStatus ?? ""),
    Type: sanitizeForOutput(j.jobType ?? ""),
    Created: sanitizeForOutput(j.createdAt ? new Date(j.createdAt).toISOString() : ""),
  }));

  const content = `## Macie Classification Jobs (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return {
    content: trimmed,
    hints: [
      "Use tl_macie_finding_summary for findings overview",
      "Use tl_macie_bucket_inventory for S3 bucket sensitivity status",
    ],
    pagination,
  };
};
