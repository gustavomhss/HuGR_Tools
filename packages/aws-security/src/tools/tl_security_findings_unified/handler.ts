import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import type { SecurityFindingsUnifiedParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { GetFindingsCommand } from "@aws-sdk/client-securityhub";

export const securityFindingsUnifiedHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<AwsSecurityProvider>): Promise<ToolResult> => {
  const params = rawParams as SecurityFindingsUnifiedParams;
  const severity = params.severity ?? "HIGH";

  const resp = await ctx.provider.securityhub.send(new GetFindingsCommand({
    Filters: { SeverityLabel: [{ Value: severity, Comparison: "EQUALS" }], RecordState: [{ Value: "ACTIVE", Comparison: "EQUALS" }] },
    MaxResults: params.limit ?? 25,
    SortCriteria: [{ Field: "SeverityLabel", SortOrder: "desc" }],
  }));

  const findings = resp.Findings ?? [];
  if (findings.length === 0) throw noDataError(`${severity} findings`, "Security Hub");

  const headers = ["Severity", "Title", "Source", "Resource", "Status"];
  const rows = findings.map(f => ({
    Severity: sanitizeForOutput(f.Severity?.Label ?? ""),
    Title: sanitizeForOutput(f.Title ?? ""),
    Source: sanitizeForOutput(f.ProductName ?? ""),
    Resource: sanitizeForOutput(f.Resources?.[0]?.Type ?? ""),
    Status: sanitizeForOutput(f.Workflow?.Status ?? ""),
  }));

  const content = `## Security Findings (${rows.length}, ${severity})\n\n${formatCSV(headers, rows)}`;
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);
  return { content: trimmed, hints: ["Use tl_vulnerability_triage for vulnerability prioritization", "Use tl_security_posture_score for overall posture"], pagination };
};
