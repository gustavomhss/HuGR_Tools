import type { ToolHandler } from "../../server.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetEnabledStandardsCommand } from "@aws-sdk/client-securityhub";

export const securityhubStandardsComplianceHandler: ToolHandler = async (_rawParams, ctx) => {
  const resp = await ctx.securityhub.send(new GetEnabledStandardsCommand({ MaxResults: 25 }));
  const standards = resp.StandardsSubscriptions ?? [];
  if (standards.length === 0) throw noDataError("security standards", "Security Hub");

  const headers = ["Standard", "Status", "ARN"];
  const rows = standards.map(s => ({
    Standard: sanitizeForOutput(s.StandardsArn?.split("/").pop() ?? ""),
    Status: sanitizeForOutput(s.StandardsStatus ?? ""),
    ARN: sanitizeForOutput(s.StandardsSubscriptionArn ?? ""),
  }));

  const content = `## Security Hub Standards (${rows.length})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_security_findings_unified for findings across standards", "Use tl_security_posture_score for overall score"], pagination };
};
